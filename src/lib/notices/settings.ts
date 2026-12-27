import "server-only";

import { db } from "@/lib/db";
import { DEFAULT_QUIET_HOURS, isQuietHours, type Person, type QuietHours, zoneOf } from "@/lib/notices/quiet-hours";

/** The only reader and writer of when a person wants no messages. */

/**
 * When this person can be written to, and whether they want one email a day. Null: an address without an account. A blocked
 * person has no daily summary, whatever they chose: it only links to pages they can't open, so each email goes alone.
 */
export async function personFor(userId: string | null): Promise<Person> {
  const user = userId
    ? await db.user.findUnique({
        where: { id: userId },
        select: {
          timezone: true,
          banned: true,
          noticeSettings: true,
          noticePreferences: { where: { kind: "daily-summary", channel: "EMAIL", enabled: true }, select: { id: true } },
        },
      })
    : null;
  const stored = user?.noticeSettings;
  return {
    quiet: !stored
      ? DEFAULT_QUIET_HOURS
      : stored.quietFrom === null || stored.quietUntil === null
        ? null
        : { from: stored.quietFrom, until: stored.quietUntil },
    zone: zoneOf(user?.timezone),
    summary: user !== null && !user.banned && user.noticePreferences.length > 0,
  };
}

/** Stores the quiet hours, or that there are none. False when they are too long or no times of a day. */
export async function setQuietHours(userId: string, quiet: QuietHours | null): Promise<boolean> {
  if (quiet && !isQuietHours(quiet)) return false;
  const data = { quietFrom: quiet?.from ?? null, quietUntil: quiet?.until ?? null };
  await db.noticeSettings.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  await askAgain(userId);
  return true;
}

/** After a change of these choices: what waits for the morning is looked at again by the next sweep. */
export async function askAgain(userId: string): Promise<void> {
  const now = new Date();
  await db.outboxEmail.updateMany({
    where: {
      status: "PENDING",
      attempts: 0,
      summaryId: null,
      dueAt: { lte: now },
      OR: [{ userId }, { interest: { is: { userId } } }],
    },
    data: { summaryAt: null, nextAttemptAt: now },
  });
}
