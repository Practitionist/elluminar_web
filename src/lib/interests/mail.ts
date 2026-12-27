import "server-only";

import * as Sentry from "@sentry/nextjs";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { BRAND } from "@/lib/brand";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { INTEREST_DAILY_LIMIT, type NewReminder } from "@/lib/email/outbox";
import { UNCONFIRMED_DAYS, waitingWhere } from "@/lib/interests/entries";
import { confirmPage, interestStopLinks } from "@/lib/interests/links";
import { cohortOf, findOffer, isOpen, type Offer, offerPath, seatBlocker } from "@/lib/interests/offer";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { titleForEmail } from "@/lib/names";
import { whoGets } from "@/lib/notices/choices";

/**
 * The two emails of "Notify me": the question to a typed address, and the one message when the item opens. The form is open to
 * anyone, so a typed address may be somebody else's. It is asked at most once a day whatever is typed, and never again for
 * some days after a no. The limits are counted in the database, so they hold without Redis.
 */

const DAY = 86_400_000;
/** Questions a day in all. Resend's free plan sends 100 emails a day, sign-up and receipts among them. */
export const QUESTIONS_PER_DAY = 20;
/** Questions that could not go out at once, tried in one run of the sweep, and how long it may take. */
const RETRY_BATCH = 10;
const RETRY_BUDGET_MS = 30_000;
const SEND_TIMEOUT_MS = 10_000;
/** Any constant: it only has to be the same for every claim. */
const CLAIM_LOCK = 26_003;
/** One free seat is told to so many people a day, in the order in which they asked. */
export const TOLD_PER_SEAT_A_DAY = 10;

/** Takes the day's place for this address, or null. One claim at a time, so requests that come together send one email. */
async function claimQuestion(email: string, now: Date) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CLAIM_LOCK}::bigint)`;
    const leftAlone = await tx.productInterest.count({
      where: {
        email,
        OR: [
          { mailedAt: { gt: new Date(now.getTime() - DAY) } },
          { confirmedAt: null, stoppedAt: { not: null } },
        ],
      },
    });
    if (leftAlone > 0) return null;
    const midnight = new Date(new Date(now).setUTCHours(0, 0, 0, 0));
    const today = await tx.productInterest.count({ where: { mailedAt: { gte: midnight } } });
    if (today >= QUESTIONS_PER_DAY) return null;
    const entry = await tx.productInterest.findFirst({
      where: { email, confirmedAt: null, stoppedAt: null, mailedAt: null },
      orderBy: { createdAt: "asc" },
      select: { id: true, product: { select: { title: true } }, cohort: { select: { name: true } } },
    });
    if (!entry) return null;
    await tx.productInterest.update({ where: { id: entry.id }, data: { mailedAt: now } });
    return entry;
  });
}

/** Asks the owner of a typed address whether they want this. Returns whether an email went out. */
export async function askAddress(email: string, now = new Date()): Promise<boolean> {
  // The address of an account whose owner wants no such email, or that is banned, is not written to.
  const reader = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (reader && !(await whoGets("notify-me", "EMAIL", [reader.id])).has(reader.id)) return false;
  const entry = await claimQuestion(email, now);
  if (!entry) return false;
  const name = titleForEmail(entry.product.title);
  const what = entry.cohort ? `a seat is free in “${name}”, ${titleForEmail(entry.cohort.name)}` : `“${name}” opens`;
  const url = confirmPage(entry.id);
  try {
    await sendEmail(
      {
        kind: "notify-me",
        to: email,
        subject: `Do you want to hear when ${entry.cohort ? "a seat is free" : "this opens"}? ${name}`,
        text: [
          `Someone typed this address on ${BRAND.name} and asked us to write to it once, when ${what}.`,
          `If that was you, open this page and say yes: ${url}`,
          `If it was not you, do nothing. You get no message, and we delete the address after ${UNCONFIRMED_DAYS} days.`,
        ].join("\n\n"),
        why: `You got this email because this address was typed on ${BRAND.name}.`,
        action: { label: "Say yes", url },
        stop: interestStopLinks(entry.id),
      },
      // The same key for a day, so another try after a timeout is no second email.
      { key: `notify-me-question/${entry.id}`, timeoutMs: SEND_TIMEOUT_MS },
    );
    return true;
  } catch (err) {
    Sentry.captureException(err, { tags: { area: "notify-me" } });
    // The next sweep tries again. Its email has the same key and the same words.
    await db.productInterest.updateMany({ where: { id: entry.id }, data: { mailedAt: null } });
    return false;
  }
}

/**
 * Questions that did not go out when the address was typed: the provider failed, the day's share was used up, or the address
 * had been asked about something else that day.
 */
export async function askWaitingAddresses(now = new Date()): Promise<{ questionsSent: number }> {
  const waiting = await db.productInterest.findMany({
    where: { email: { not: null }, confirmedAt: null, stoppedAt: null, mailedAt: null },
    orderBy: { createdAt: "asc" },
    distinct: ["email"],
    take: RETRY_BATCH,
    select: { email: true },
  });
  const startedAt = Date.now();
  let questionsSent = 0;
  for (const { email } of waiting) {
    if (Date.now() - startedAt > RETRY_BUDGET_MS) break;
    if (await askAddress(email!, now)) questionsSent += 1;
  }
  return { questionsSent };
}

const ENTRY = { id: true, productId: true, cohortId: true } satisfies Prisma.ProductInterestSelect;
type Entry = Prisma.ProductInterestGetPayload<{ select: typeof ENTRY }>;

/** What waits is there now, with the item it belongs to, or null. */
async function openedOffer(item: Pick<Entry, "productId" | "cohortId">, now: Date): Promise<Offer | null> {
  const offer = await findOffer(item.productId);
  if (!offer) return null;
  if (!item.cohortId) return (await isOpen(offer, now)) ? offer : null;
  return cohortOf(offer, item.cohortId) && (await seatBlocker(item.cohortId, now)) === null ? offer : null;
}

/** People who have it by now are not told that they can get it. */
const withoutIt = ({ productId, cohortId }: Pick<Entry, "productId" | "cohortId">) =>
  ({
    OR: [
      { userId: null },
      {
        user: {
          enrollments: {
            none: {
              courseId: productId,
              ...(cohortId ? { cohortId } : {}),
              ...accessGrantingEnrollmentWhere(),
            },
          },
        },
      },
    ],
  }) satisfies Prisma.ProductInterestWhereInput;

/** The next people in line: those who were never written to, as many as the last 24 hours leave room for. */
async function nextInLine(item: Pick<Entry, "productId" | "cohortId">, now: Date): Promise<Entry[]> {
  const lately = { gt: new Date(now.getTime() - DAY) };
  // Both reads see the same moment: a run that queues ten in between would otherwise bring this one to the next ten.
  return db.$transaction(
    async (tx) => {
      const queued = await tx.outboxEmail.count({
        where: { kind: "notify-me", createdAt: lately, interest: { is: item } },
      });
      return tx.productInterest.findMany({
        where: {
          ...item,
          ...waitingWhere,
          ...withoutIt(item),
          outboxEmails: { none: { OR: [{ attempts: { gt: 0 } }, { createdAt: lately }] } },
        },
        orderBy: [{ confirmedAt: "asc" }, { id: "asc" }],
        take: Math.max(0, (item.cohortId ? TOLD_PER_SEAT_A_DAY : INTEREST_DAILY_LIMIT) - queued),
        select: ENTRY,
      });
    },
    { isolationLevel: "RepeatableRead" },
  );
}

/** The one message to each person whose turn it is. `only` asks about one entry again, right before it is sent. */
export async function interestEmails(
  now: Date,
  window: { dueAt: Date; usefulUntil: Date },
  only?: { aboutId: string },
): Promise<NewReminder[]> {
  if (only) {
    const entry = await db.productInterest.findFirst({
      where: { id: only.aboutId, ...waitingWhere },
      select: ENTRY,
    });
    const offer = entry && (await openedOffer(entry, now));
    return offer ? [message(entry, offer, window)] : [];
  }
  const items = await db.productInterest.groupBy({
    by: ["productId", "cohortId"],
    where: { ...waitingWhere, outboxEmails: { none: { attempts: { gt: 0 } } } },
  });
  const found: NewReminder[] = [];
  for (const { productId, cohortId } of items) {
    const offer = await openedOffer({ productId, cohortId }, now);
    if (!offer) continue;
    const entries = await nextInLine({ productId, cohortId }, now);
    found.push(...entries.map((entry) => message(entry, offer, window)));
  }
  return found;
}

function message(entry: Entry, offer: Offer, window: { dueAt: Date; usefulUntil: Date }): NewReminder {
  const title = titleForEmail(offer.title);
  const url = `${env.NEXT_PUBLIC_APP_URL}${offerPath(offer)}`;
  const cohort = entry.cohortId && cohortOf(offer, entry.cohortId);
  return {
    aboutId: entry.id,
    aboutAt: window.dueAt,
    interestId: entry.id,
    ...window,
    subject: cohort ? `A seat is free: ${title}` : `Now open: ${title}`,
    text: [
      cohort
        ? `You asked us to tell you when a seat is free in “${title}”, ${titleForEmail(cohort.name)}. There is one now.`
        : `You asked us to tell you when “${title}” opens. You can get it now.`,
      ...(cohort
        ? [
            `The seat is not held for you. We tell ${TOLD_PER_SEAT_A_DAY} people a day, in the order in which they asked, and the first to take it gets it.`,
          ]
        : []),
      `See the page: ${url}`,
      "This is the only message about it. We now delete your entry.",
    ].join("\n\n"),
  };
}
