import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { readInterestToken } from "@/lib/interests/links";
import { setChoice } from "@/lib/notices/choices";
import { keptSince, RETENTION } from "@/lib/retention";

/** The only writer of `ProductInterest`: who waits for what (issue #134, part 2). */

export const UNCONFIRMED_DAYS = RETENTION.unconfirmedAddresses.days;

export type Item = { productId: string; cohortId: string | null };

/** People who said yes and did not take it back. */
export const waitingWhere = {
  confirmedAt: { not: null },
  stoppedAt: null,
} satisfies Prisma.ProductInterestWhereInput;

/** Its message went out, or was tried: it is not tried again, and the entry only waits for the daily job. */
export const toldWhere = {
  outboxEmails: { some: { attempts: { gt: 0 } } },
} satisfies Prisma.ProductInterestWhereInput;

/** Someone signed in waits. Repeating it changes nothing. One who was told before waits anew. */
export async function addForUser(user: { id: string; email: string }, item: Item): Promise<void> {
  // Asking for the message is a yes to its kind, whatever was switched off before.
  await setChoice({ userId: user.id, kind: "notify-me", channel: "EMAIL", on: true, from: "PAGE" });
  await db.$transaction(async (tx) => {
    await tx.productInterest.deleteMany({
      where: { userId: user.id, ...item, OR: [{ stoppedAt: { not: null } }, toldWhere] },
    });
    await tx.productInterest.createMany({
      data: [{ userId: user.id, ...item, confirmedAt: new Date() }],
      skipDuplicates: true,
    });
    // The same person typed the address before they signed in.
    await tx.productInterest.updateMany({
      where: { email: user.email.toLowerCase(), ...item, stoppedAt: null },
      data: { stoppedAt: new Date() },
    });
  });
}

/** Someone typed an address. It gets nothing but one question until its owner says yes. */
export async function addForAddress(email: string, item: Item): Promise<void> {
  await db.productInterest.createMany({ data: [{ email, ...item }], skipDuplicates: true });
}

export async function removeForUser(userId: string, item: Item): Promise<void> {
  await db.productInterest.deleteMany({ where: { userId, ...item } });
}

export async function isWaiting(userId: string, item: Item): Promise<boolean> {
  const count = await db.productInterest.count({
    where: { userId, ...item, ...waitingWhere, NOT: toldWhere },
  });
  return count > 0;
}

const ITEM_NAME = {
  id: true,
  product: { select: { title: true } },
  cohort: { select: { name: true } },
} satisfies Prisma.ProductInterestSelect;

/**
 * What the owner of the address can say yes to with this link: everything that waits for an answer from the same address,
 * because an address is asked once a day at most. Null when the link is not ours, or its entry is gone.
 */
export async function openQuestions(token: string) {
  const id = readInterestToken("confirm", token);
  const entry = id && (await db.productInterest.findUnique({ where: { id }, select: { email: true } }));
  if (!entry || !entry.email) return null;
  const open = await db.productInterest.findMany({
    where: { email: entry.email, confirmedAt: null, stoppedAt: null },
    orderBy: { createdAt: "asc" },
    select: ITEM_NAME,
  });
  return open.map(({ id, product, cohort }) => ({
    id,
    name: cohort ? `${product.title}, ${cohort.name}` : product.title,
  }));
}

/** The owner of the address says yes to these entries, which the page showed. False when the link is not ours. */
export async function confirmEntries(token: string, ids: string[]): Promise<boolean> {
  const id = readInterestToken("confirm", token);
  if (!id) return false;
  await db.$transaction(async (tx) => {
    const entry = await tx.productInterest.findUnique({ where: { id }, select: { email: true } });
    if (!entry?.email) return;
    const { email } = entry;
    const now = new Date();
    await tx.productInterest.updateMany({
      where: { id: { in: ids }, email, confirmedAt: null, stoppedAt: null },
      data: { confirmedAt: now },
    });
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

/**
 * No more of this. It ends the entry of the link and every question to the same address that is still open. The rows stay for
 * a few days, so that the address is left alone and not asked anew by the next one who types it.
 */
export async function stopEntry(token: string): Promise<boolean> {
  const id = readInterestToken("stop", token);
  if (!id) return false;
  const entry = await db.productInterest.findUnique({ where: { id }, select: { email: true } });
  if (!entry) return true;
  await db.productInterest.updateMany({
    where: {
      stoppedAt: null,
      OR: [{ id }, ...(entry.email ? [{ email: entry.email, confirmedAt: null }] : [])],
    },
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
 * Deletes entries whose message went out a day ago, taken back a day ago, never confirmed in 3 days, older than 12 months, or
 * for something that will not open again. A day later and not at once, because the day's limits are counted from the rows.
 */
export async function purgeInterests(now: Date): Promise<number> {
  const before = (what: Parameters<typeof keptSince>[0]) => ({ lt: keptSince(what, now) });
  const { count } = await db.productInterest.deleteMany({
    where: {
      OR: [
        { outboxEmails: { some: { status: { in: ["SENT", "HELD", "FAILED"] }, lastAttemptAt: before("finishedWaiting") } } },
        { confirmedAt: { not: null }, stoppedAt: before("finishedWaiting") },
        { confirmedAt: null, createdAt: before("unconfirmedAddresses") },
        { createdAt: before("waitingAddresses") },
        { product: { status: "ARCHIVED" } },
        {
          cohort: {
            OR: [
              { status: { in: ["RUNNING", "COMPLETED", "CANCELLED"] } },
              { enrollmentClosesAt: { lt: now } },
            ],
          },
        },
      ],
    },
  });
  return count;
}
