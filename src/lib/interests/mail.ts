import "server-only";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { BRAND } from "@/lib/brand";
import { db } from "@/lib/db";
import { INTEREST_DAILY_LIMIT, type NewReminder, QUESTION_DAILY_LIMIT } from "@/lib/email/outbox";
import { toldWhere, triedEmail, unansweredWhere, UNCONFIRMED_DAYS, waitingWhere } from "@/lib/interests/entries";
import { cohortOf, findOffer, isOpen, type Offer, offerPath, seatBlocker } from "@/lib/interests/offer";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { titleForEmail } from "@/lib/names";
import { whoGets } from "@/lib/notices/choices";

/**
 * The two emails of "Notify me", both sent by the outbox: the question to a typed address, and the one message when the item
 * opens. The form is open to anyone, so a typed address may be somebody else's. It is asked at most once in 24 hours whatever
 * is typed, and left alone after a no. The outbox counts both among the day's reminders, keeps the finished words for a retry
 * and picks up a send that was cut short.
 */

type Tx = Prisma.TransactionClient;
type Window = { dueAt: Date; usefulUntil: Date };

const DAY = 86_400_000;
/** One free seat is told to so many people a day, in the order in which they asked. */
export const TOLD_PER_SEAT_A_DAY = 10;
/** Rows read at a time while looking for people who can be written to. */
const PAGE = 50;

/** The accounts behind these rows, by the row's id: its own, or the one that has the typed address. */
async function accountsOf(client: Tx, rows: Array<{ id: string; userId: string | null; email: string | null }>) {
  const typed = await client.user.findMany({
    where: { email: { in: rows.flatMap((r) => r.email ?? []) } },
    select: { id: true, email: true },
  });
  const byEmail = new Map(typed.map((u) => [u.email, u.id]));
  return new Map(rows.map((r) => [r.id, r.userId ?? (r.email ? byEmail.get(r.email) : undefined)]));
}

/** Rows whose reader has no account, or gets this kind: not banned, not erased, not switched off. */
async function reachable<R extends { id: string; userId: string | null; email: string | null }>(client: Tx, rows: R[]) {
  const accounts = await accountsOf(client, rows);
  const wants = await whoGets("notify-me", "EMAIL", [...accounts.values()].filter((id) => id !== undefined), client);
  return { accounts, rows: rows.filter((r) => !accounts.get(r.id) || wants.has(accounts.get(r.id)!)) };
}

/** Goes down the line, page by page, until `room` rows pass, so that nobody who can't be written to takes a place. */
async function firstThatPass<R extends { id: string }>(
  room: number,
  read: (after: string | undefined) => Promise<R[]>,
  pass: (rows: R[]) => Promise<R[]>,
): Promise<R[]> {
  const found: R[] = [];
  let after: string | undefined;
  while (found.length < room) {
    const rows = await read(after);
    found.push(...(await pass(rows)));
    if (rows.length < PAGE) break;
    after = rows.at(-1)!.id;
  }
  return found.slice(0, Math.max(0, room));
}
const pageAfter = (id: string | undefined) => ({ take: PAGE, ...(id ? { cursor: { id }, skip: 1 } : {}) });

const QUESTION = {
  id: true,
  userId: true,
  email: true,
  waiterKey: true,
  product: { select: { title: true } },
  cohort: { select: { name: true } },
} satisfies Prisma.ProductInterestSelect;
type Question = Prisma.ProductInterestGetPayload<{ select: typeof QUESTION }>;

/** Addresses that said no lately, or that a question went to in the last 24 hours, is on its way to, or may have reached. */
async function leftAlone(keys: string[], now: Date): Promise<Set<string>> {
  const [stopped, asked] = await Promise.all([
    db.productInterest.findMany({
      where: { waiterKey: { in: keys }, stoppedAt: { not: null } },
      select: { waiterKey: true },
    }),
    db.outboxEmail.findMany({
      where: {
        kind: "notify-me-question",
        aboutId: { in: keys },
        OR: [
          { status: "PENDING" },
          { ...triedEmail, lastAttemptAt: { gt: new Date(now.getTime() - DAY) } },
        ],
      },
      select: { aboutId: true },
    }),
  ]);
  return new Set([...stopped.map((s) => s.waiterKey), ...asked.map((a) => a.aboutId)]);
}

/**
 * The questions that should be out now: one per address, about the entry that waits longest and was never asked about.
 * `waiterKey` looks at one address alone.
 */
export async function questionsToAsk(now: Date, window: Window, waiterKey?: string): Promise<NewReminder[]> {
  const asked = new Set<string>();
  const questions = await firstThatPass<Question>(
    waiterKey ? 1 : QUESTION_DAILY_LIMIT,
    (after) =>
      db.productInterest.findMany({
        where: {
          ...unansweredWhere,
          waiterKey,
          outboxEmails: { none: { kind: "notify-me-question", ...triedEmail } },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: QUESTION,
        ...pageAfter(after),
      }),
    async (page) => {
      const { rows } = await reachable(db, page);
      const quiet = await leftAlone(rows.map((r) => r.waiterKey), now);
      return rows.filter((r) => {
        if (quiet.has(r.waiterKey) || asked.has(r.waiterKey)) return false;
        asked.add(r.waiterKey);
        return true;
      });
    },
  );
  return questions.map((row) => question(row, window));
}

function question({ id, waiterKey, product, cohort }: Question, window: Window): NewReminder {
  const title = titleForEmail(product.title);
  const what = cohort ? `a seat is free in “${title}”, ${titleForEmail(cohort.name)}` : `“${title}” opens`;
  return {
    aboutId: waiterKey,
    aboutAt: window.dueAt,
    interestId: id,
    ...window,
    subject: `Do you want to hear when ${cohort ? "a seat is free" : "this opens"}? ${title}`,
    text: [
      `Someone typed this address on ${BRAND.name} and asked us to write to it once, when ${what}.`,
      `If that was you, say yes on the page below. If it was not you, do nothing: you get no message, and we delete the address after ${UNCONFIRMED_DAYS} days.`,
    ].join("\n\n"),
  };
}

/** The reminder's question. `only` asks, right before sending, whether something is still unanswered and nobody said no. */
export async function interestQuestions(
  now: Date,
  window: Window,
  only?: { aboutId: string },
): Promise<NewReminder[]> {
  if (!only) return questionsToAsk(now, window);
  const waiterKey = only.aboutId;
  if ((await db.productInterest.count({ where: { waiterKey, stoppedAt: { not: null } } })) > 0) return [];
  const row = await db.productInterest.findFirst({ where: { waiterKey, ...unansweredWhere }, select: QUESTION });
  return row ? [question(row, window)] : [];
}

const ENTRY = { id: true, productId: true, cohortId: true, userId: true, email: true } satisfies Prisma.ProductInterestSelect;
type Entry = Prisma.ProductInterestGetPayload<{ select: typeof ENTRY }>;
type Item = Pick<Entry, "productId" | "cohortId">;

/** The item somebody waits for, when it is there now, or null. */
async function openedOffer(item: Item, now: Date): Promise<Offer | null> {
  const offer = await findOffer(item.productId, now);
  if (!offer) return null;
  if (!item.cohortId) return (await isOpen(offer, now)) ? offer : null;
  return cohortOf(offer, item.cohortId) && (await seatBlocker(item.cohortId, now)) === null ? offer : null;
}

/** Who can be told that they can get it: they get this kind of email, and don't have it by now, with whatever address. */
async function tellable(client: Tx, { productId, cohortId }: Item, entries: Entry[]): Promise<Entry[]> {
  const { accounts, rows } = await reachable(client, entries);
  const people = { userId: { in: [...accounts.values()].filter((id) => id !== undefined) } };
  const enrolled = await client.enrollment.findMany({
    where: {
      ...people,
      courseId: productId,
      ...(cohortId ? { cohortId } : {}),
      ...accessGrantingEnrollmentWhere(),
    },
    select: { userId: true },
  });
  const running = await client.projectRun.findMany({
    where: { ...people, projectId: productId, status: { notIn: ["WITHDRAWN", "REFUNDED"] } },
    select: { userId: true },
  });
  const have = new Set([...enrolled, ...running].map((r) => r.userId));
  return rows.filter((r) => !have.has(accounts.get(r.id) ?? ""));
}

/** The next people in line, as many as the attempts of the last 24 hours and what is on its way leave room for. */
async function nextInLine(item: Item, now: Date): Promise<Entry[]> {
  // All reads see the same moment: a run that queues ten in between would otherwise bring this one to the next ten.
  return db.$transaction(
    async (tx) => {
      const taken = await tx.outboxEmail.count({
        where: {
          kind: "notify-me",
          interest: { is: { productId: item.productId, cohortId: item.cohortId } },
          OR: [{ status: "PENDING" }, { lastAttemptAt: { gt: new Date(now.getTime() - DAY) } }],
        },
      });
      return firstThatPass<Entry>(
        (item.cohortId ? TOLD_PER_SEAT_A_DAY : INTEREST_DAILY_LIMIT) - taken,
        (after) =>
          tx.productInterest.findMany({
            where: {
              productId: item.productId,
              cohortId: item.cohortId,
              ...waitingWhere,
              outboxEmails: { none: { kind: "notify-me", OR: [triedEmail, { status: "PENDING" }] } },
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: ENTRY,
            ...pageAfter(after),
          }),
        (page) => tellable(tx, item, page),
      );
    },
    { isolationLevel: "RepeatableRead" },
  );
}

/** The one message to each person whose turn it is. `only` asks about one entry again, right before it is sent. */
export async function interestEmails(
  now: Date,
  window: Window,
  only?: { aboutId: string },
): Promise<NewReminder[]> {
  if (only) {
    const entry = await db.productInterest.findFirst({
      where: { id: only.aboutId, ...waitingWhere },
      select: ENTRY,
    });
    const offer = entry && (await openedOffer(entry, now));
    return offer && (await tellable(db, entry, [entry])).length > 0 ? [message(entry, offer, window)] : [];
  }
  const items = await db.productInterest.groupBy({
    by: ["productId", "cohortId"],
    where: { ...waitingWhere, NOT: toldWhere },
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

function message(entry: Entry, offer: Offer, window: Window): NewReminder {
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
