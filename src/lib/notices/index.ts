import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { browserUsefulUntil, queueBrowserMessages } from "@/lib/browser-messages/outbox";
import { db } from "@/lib/db";
import type { ReminderKind } from "@/lib/email/outbox";
import { isoDay, istDay } from "@/lib/ist";
import { whoGets } from "@/lib/notices/choices";
import type { AppKind } from "@/lib/notices/kinds";
import { type Unread, UNREAD_SHOWN } from "@/lib/notices/unread";
import { keptSince } from "@/lib/retention";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/**
 * The only writer of notices in the app. Which kinds there are: `./kinds.ts`. What people switched off: `./choices.ts`.
 * Email goes through `src/lib/email`, which asks the same two, and messages in the browser go with the notice. Overview: docs/start-here/05-async-and-reliability.md,
 * "Notices and choices".
 */

/** A class or call that is set, moved or cancelled: when it begins, or began before, whichever is first. Near ones don't wait at night. */
type NoticeAbout =
  | { kind: Exclude<AppKind, "class-change" | "cohort-change">; startsAt?: undefined }
  | { kind: "class-change"; startsAt: Date }
  /** The next moment somebody would come for, or null when there is none. */
  | { kind: "cohort-change"; startsAt: Date | null };

export type Notice = Pick<
  Prisma.NotificationCreateManyInput,
  "userId" | "category" | "title" | "body" | "actionUrl"
> &
  NoticeAbout & {
  /**
   * For a notice that a job may try to send again: what it is about, its kind, the row, and the date or stage. The database
   * keeps one per person and key, so the words can change without anybody being told twice.
   */
  dedupeKey?: string;
  /** A finder of `src/lib/reminders.ts` that is asked, right before the message in the browser goes out, whether this is still true. */
  recheck?: { reminder: ReminderKind; aboutId: string; aboutAt: Date };
};

/**
 * Tells these people, except who is erased, banned (unless the kind reaches them), switched the kind off, or has a notice with the same key. Returns how
 * many were told. Pass the transaction of the event it is about; safe in two runs at once.
 */
export async function notify(
  client: Prisma.TransactionClient,
  notices: Notice | Notice[],
): Promise<number> {
  let written = 0;
  for (const [kind, group] of Map.groupBy([notices].flat(), (n) => n.kind)) {
    const told = await whoGets(
      kind,
      "APP",
      group.map((n) => n.userId),
      client,
    );
    const data = group
      .filter(({ userId }) => told.has(userId))
      .map(({ userId, category, title, body, actionUrl, dedupeKey }) => ({ userId, category, title, body, actionUrl, dedupeKey }));
    const rows =
      data.length === 0
        ? []
        : await client.notification.createManyAndReturn({
            data,
            skipDuplicates: true,
            select: { id: true, userId: true, dedupeKey: true, actionUrl: true },
          });
    written += rows.length;

    const starts = group.flatMap(({ startsAt }) => startsAt?.getTime() ?? []);
    const usefulUntil = browserUsefulUntil(starts.length > 0 ? new Date(Math.min(...starts)) : undefined);
    await queueBrowserMessages(
      kind,
      [
        // Only with a notice that is new, so that a job that runs again tells nobody twice.
        ...rows.map((n) => ({
          userId: n.userId,
          key: n.dedupeKey ?? n.id,
          path: n.actionUrl,
          noticeId: n.id,
          usefulUntil,
          ...(n.dedupeKey ? group.find((g) => g.userId === n.userId && g.dedupeKey === n.dedupeKey)?.recheck : undefined),
        })),
        // Who switched the notice off can still want the message.
        ...group
          .filter(({ userId }) => !told.has(userId))
          .map((n) => ({ userId: n.userId, key: n.dedupeKey, path: n.actionUrl, usefulUntil })),
      ],
      client,
    );
  }
  return written;
}

export const noticeKey = (about: string, id: string, day: Date, stage: string) =>
  [about, id, isoDay(istDay(day)), stage].join(":");

/** `notify` for a job that may run again: each notice must have its key. */
export const notifyOnce = (
  notices: Array<Notice & { dedupeKey: string }>,
  client: Prisma.TransactionClient = db,
) => notify(client, notices);

/** The number in the menu. */
export async function countUnread(userId: string): Promise<Unread> {
  const count = await db.notification.count({
    where: { userId, readAt: null },
    take: UNREAD_SHOWN + 1,
  });
  return { count, at: Date.now() };
}

/** Marks a person's own notices as read: one, or all of them. */
export async function markRead(userId: string, id?: string): Promise<void> {
  await db.notification.updateMany({ where: { userId, id, readAt: null }, data: { readAt: new Date() } });
}

const OLD_BATCH = 1_000;

/** Deletes old notices, read or not. What they were about has its own page. */
export async function purgeNotices(now = new Date(), until: Until = Infinity): Promise<number> {
  let deleted = 0;
  for (;;) {
    const { count } = await db.notification.deleteMany({
      where: { createdAt: { lt: keptSince("notices", now) } },
      limit: OLD_BATCH,
    });
    deleted += count;
    if (count < OLD_BATCH || timeIsUp(until)) return deleted;
  }
}
