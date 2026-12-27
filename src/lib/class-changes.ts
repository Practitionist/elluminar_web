import "server-only";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { type NewReminder, queueEmails } from "@/lib/email/outbox";
import { sanitizeName, titleForEmail } from "@/lib/names";
import { notify, type Notice } from "@/lib/notices";

/**
 * A class, kickoff or live defense that was set, moved or cancelled, or got another link. Everybody in it gets a notice in the
 * app and a message in the browser. When it is near they also get an email, and both leave right after the change is stored
 * (`sendChangeNow` in `src/lib/reminders.ts`), because a reminder with the old time may have gone out already.
 */

/** As long before it as the first reminder of a call. */
const NEAR_MS = 24 * 3_600_000;

/** A new link still helps whoever waits in the old meeting after the start. */
export const whileJoining = (startsAt: Date) => new Date(Math.max(startsAt.getTime(), Date.now() + 3_600_000));

/** A change that is worth sending at once. */
export type NearChange = { aboutId: string; key: string };

const keyOf = (aboutId: string, at = "") => `class-change:${aboutId}:${at}`;

/**
 * Tells these people in the transaction of the change. `startsAt`: when it begins, or began before, whichever is first; the end
 * of a class that is going on. Pass what this returns to `sendChangeNow` after the commit.
 */
export async function tellClassChange(
  tx: Prisma.TransactionClient,
  about: { id: string; startsAt: Date },
  people: Array<Pick<Notice, "userId" | "category" | "title" | "body"> & { actionUrl: string }>,
): Promise<NearChange | null> {
  const at = new Date();
  const { id: aboutId, startsAt } = about;
  const key = keyOf(aboutId, at.toISOString());
  const recheck = { reminder: "class-change", aboutId, aboutAt: at } as const;
  await notify(tx, people.map((p) => ({ ...p, kind: "class-change" as const, startsAt, dedupeKey: key, recheck })));
  if (people.length === 0 || startsAt <= at || startsAt.getTime() - at.getTime() > NEAR_MS) return null;
  await queueEmails(
    "class-change",
    people.map(({ userId, title, body, actionUrl }) => ({
      aboutId,
      aboutAt: at,
      userId,
      noticeKey: key,
      dueAt: at,
      usefulUntil: startsAt,
      subject: titleForEmail(title),
      text: `${sanitizeName(body ?? "", "", 1_000)}\n\nOpen the page: ${env.NEXT_PUBLIC_APP_URL}${actionUrl}`,
    })),
    tx,
  );
  return { aboutId, key };
}

/**
 * Whether an email or a message in the browser still says how things are: only the newest change does, and none once the whole
 * cohort was cancelled, because that has its own notice for all its classes (`cancelCohort`). Nothing is found here that was not
 * queued above.
 */
export async function classChangeEmails(_now: Date, only?: { aboutId: string; userId?: string }): Promise<NewReminder[]> {
  if (!only?.userId) return [];
  const { aboutId, userId } = only;
  if ((await db.liveSession.count({ where: { id: aboutId, cohort: { status: "CANCELLED" } } })) > 0) return [];
  const newest = await db.notification.findFirst({
    where: { userId, dedupeKey: { startsWith: keyOf(aboutId) } },
    orderBy: { dedupeKey: "desc" },
    select: { title: true, body: true, dedupeKey: true },
  });
  if (!newest?.dedupeKey) return [];
  const at = new Date(newest.dedupeKey.slice(keyOf(aboutId).length));
  return [{ aboutId, aboutAt: at, userId, dueAt: at, usefulUntil: at, subject: newest.title, text: newest.body ?? "" }];
}
