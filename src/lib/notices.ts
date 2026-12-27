import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { isoDay, istDay } from "@/lib/ist";

/**
 * Notices that a job may try to send again. Each has a key that says what it is about: its kind, the row, and the date
 * or stage. The database keeps one per person and key, so the words can change without anybody being told twice.
 */

export const noticeKey = (kind: string, id: string, day: Date, stage: string) =>
  [kind, id, isoDay(istDay(day)), stage].join(":");

export type KeyedNotice = Prisma.NotificationCreateManyInput & { dedupeKey: string };

/** Sends each notice unless that person has one with its key. Safe in a transaction and in two runs at once. */
export async function notifyOnce(
  notices: KeyedNotice[],
  client: Pick<Prisma.TransactionClient, "notification"> = db,
): Promise<number> {
  if (notices.length === 0) return 0;
  const { count } = await client.notification.createMany({ data: notices, skipDuplicates: true });
  return count;
}
