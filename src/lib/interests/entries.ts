import "server-only";

import { randomUUID } from "node:crypto";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { interestToken, readInterestToken } from "@/lib/interests/links";
import { setChoice } from "@/lib/notices/choices";
import { keptSince, RETENTION } from "@/lib/retention";

/** The only writer of `ProductInterest`: who waits for what (issue #134, part 2). */

const DAY = 86_400_000;
export const UNCONFIRMED_DAYS = RETENTION.unconfirmedAddresses.days;
/** Entries in one form. The endpoint takes no more, and the page shows the next ones after the answer. */
export const ENTRIES_PER_FORM = 50;
/** Any constant: it only has to be the same for every new address. */
const KEY_LOCK = 26_003;

export type Item = { productId: string; cohortId: string | null };

/** People who said yes and did not take it back. */
export const waitingWhere = {
  confirmedAt: { not: null },
  stoppedAt: null,
} satisfies Prisma.ProductInterestWhereInput;

/** Typed addresses that have not answered. */
export const unansweredWhere = {
  email: { not: null },
  confirmedAt: null,
  stoppedAt: null,
} satisfies Prisma.ProductInterestWhereInput;

/** An email that went out, or may have. One that the delivery guard kept back reached nobody. */
export const triedEmail = {
  attempts: { gt: 0 },
  status: { not: "HELD" },
} satisfies Prisma.OutboxEmailWhereInput;

/** Its message went out, or was tried: it is not tried again, and the entry only waits for the daily job. */
export const toldWhere = {
  outboxEmails: { some: { kind: "notify-me", ...triedEmail } },
} satisfies Prisma.ProductInterestWhereInput;

/** An email of the entry counts towards a limit of the last 24 hours, so the entry can't be deleted yet. */
const countedWhere = (now: Date) =>
  ({
    outboxEmails: { some: { lastAttemptAt: { gt: new Date(now.getTime() - DAY) } } },
  }) satisfies Prisma.ProductInterestWhereInput;

/**
 * Someone signed in waits. Repeating it changes nothing. One who was told before waits anew, but not on the same day: false
 * then.
 */
export async function addForUser(user: { id: string; email: string }, item: Item): Promise<boolean> {
  // Asking for the message is a yes to its kind, whatever was switched off before.
  await setChoice({ userId: user.id, kind: "notify-me", channel: "EMAIL", on: true, from: "PAGE" });
  return db.$transaction(async (tx) => {
    const mine = { userId: user.id, ...item };
    const now = new Date();
    if ((await tx.productInterest.count({ where: { ...mine, AND: [toldWhere, countedWhere(now)] } })) > 0) {
      return false;
    }
    await tx.productInterest.deleteMany({ where: { ...mine, ...toldWhere } });
    const asked = { confirmedAt: now, createdAt: now };
    await tx.productInterest.updateMany({
      where: { ...mine, stoppedAt: { not: null } },
      data: { ...asked, stoppedAt: null },
    });
    await tx.productInterest.createMany({
      data: [{ ...mine, waiterKey: user.id, ...asked }],
      skipDuplicates: true,
    });
    // The same person typed the address before they signed in.
    await tx.productInterest.updateMany({
      where: { email: user.email.toLowerCase(), ...item, stoppedAt: null },
      data: { stoppedAt: now },
    });
    return true;
  });
}

/** Someone typed an address. It gets nothing but one question until its owner says yes. Returns the key of the address. */
export async function addForAddress(email: string, item: Item): Promise<string> {
  return db.$transaction(async (tx) => {
    // One at a time, so that two first requests for an address don't give it two keys, and with them two questions.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${KEY_LOCK}::bigint)`;
    const known = await tx.productInterest.findFirst({ where: { email }, select: { waiterKey: true } });
    const waiterKey = known?.waiterKey ?? randomUUID();
    await tx.productInterest.createMany({ data: [{ email, waiterKey, ...item }], skipDuplicates: true });
    return waiterKey;
  });
}

/** The row stays until the daily job, because the limits of the day are counted from it. */
export async function removeForUser(userId: string, item: Item): Promise<void> {
  await db.productInterest.updateMany({
    where: { userId, ...item, stoppedAt: null },
    data: { stoppedAt: new Date() },
  });
}

export async function isWaiting(userId: string, item: Item): Promise<boolean> {
  const count = await db.productInterest.count({
    where: { userId, ...item, ...waitingWhere, NOT: toldWhere },
  });
  return count > 0;
}

async function named(where: Prisma.ProductInterestWhereInput) {
  const entries = await db.productInterest.findMany({
    where,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: ENTRIES_PER_FORM,
    select: { id: true, product: { select: { title: true } }, cohort: { select: { name: true } } },
  });
  return entries.map(({ id, product, cohort }) => ({
    id,
    name: cohort ? `${product.title}, ${cohort.name}` : product.title,
  }));
}

/**
 * What the owner of an address can say yes to, and what they said yes to: everything of the address, because it is asked once
 * a day at most. Null when the link is not ours, or nothing is left of the address.
 */
export async function answersFor(token: string) {
  const waiterKey = readInterestToken("confirm", token);
  if (!waiterKey || (await db.productInterest.count({ where: { waiterKey } })) === 0) return null;
  const [open, waiting] = await Promise.all([
    named({ waiterKey, ...unansweredWhere }),
    named({ waiterKey, ...waitingWhere, NOT: toldWhere }),
  ]);
  return { open, waiting, stopToken: interestToken("stop", waiterKey) };
}

/** The owner of the address says yes to these entries, which the page showed. False when the link is not ours. */
export async function confirmEntries(token: string, ids: string[]): Promise<boolean> {
  const waiterKey = readInterestToken("confirm", token);
  if (!waiterKey) return false;
  await db.$transaction(async (tx) => {
    const now = new Date();
    const [entry] = await tx.productInterest.updateManyAndReturn({
      where: { id: { in: ids }, waiterKey, ...unansweredWhere },
      data: { confirmedAt: now },
      select: { email: true },
    });
    if (!entry?.email) return;
    const { email } = entry;
    // Whoever also waits with their account gets one message, not two.
    const own = await tx.productInterest.findMany({
      where: { user: { email }, ...waitingWhere },
      select: { productId: true, cohortId: true },
    });
    for (const item of own) {
      await tx.productInterest.updateMany({
        where: { email, ...item, stoppedAt: null },
        data: { stoppedAt: now },
      });
    }
  });
  return true;
}

/** Everything the person behind a stop link waits for or was asked about. Null when the link is not ours. */
export async function stoppable(token: string) {
  const waiterKey = readInterestToken("stop", token);
  return waiterKey === null ? null : named({ waiterKey, stoppedAt: null, NOT: toldWhere });
}

/**
 * No more of this: one entry, or everything of this person. The rows stay for a while, so that the address is left alone and
 * not asked anew by the next one who types it. False when the link is not ours.
 */
export async function stopEntries(token: string, id?: string): Promise<boolean> {
  const waiterKey = readInterestToken("stop", token);
  if (!waiterKey) return false;
  await db.productInterest.updateMany({
    where: { waiterKey, id, stoppedAt: null },
    data: { stoppedAt: new Date() },
  });
  return true;
}

/** How many wait for each of these items. Never who. */
export async function countWaiting(productId: string) {
  const rows = await db.productInterest.groupBy({
    by: ["cohortId"],
    where: { productId, ...waitingWhere, NOT: toldWhere },
    _count: { _all: true },
  });
  const cohorts = await db.cohort.findMany({
    where: { id: { in: rows.flatMap((r) => r.cohortId ?? []) } },
    select: { id: true, name: true },
  });
  return rows.map((r) => ({
    cohort: cohorts.find((c) => c.id === r.cohortId)?.name ?? null,
    people: r._count._all,
  }));
}

/**
 * Deletes entries whose message went out, taken back a day ago, never confirmed in 3 days, older than 12 months, or for
 * something that will not open again. None of them while one of its emails counts towards a limit of the last 24 hours.
 */
export async function purgeInterests(now: Date): Promise<number> {
  const before = (what: Parameters<typeof keptSince>[0]) => ({ lt: keptSince(what, now) });
  const { count } = await db.productInterest.deleteMany({
    where: {
      NOT: countedWhere(now),
      OR: [
        { outboxEmails: { some: { kind: "notify-me", status: { in: ["SENT", "FAILED"] } } } },
        { confirmedAt: { not: null }, stoppedAt: before("finishedWaiting") },
        { confirmedAt: null, createdAt: before("unconfirmedAddresses") },
        { createdAt: before("waitingAddresses") },
        { product: { status: "ARCHIVED" } },
        {
          cohort: {
            OR: [
              { status: { in: ["RUNNING", "COMPLETED", "CANCELLED"] } },
              { enrollmentClosesAt: { lt: now } },
              { startsAt: { lte: now } },
            ],
          },
        },
      ],
    },
  });
  return count;
}
