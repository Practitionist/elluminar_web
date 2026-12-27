import "server-only";

import { randomUUID } from "node:crypto";

import { env } from "@/env";
import type { BrowserMessage, Prisma } from "@/generated/prisma/client";
import { BRAND } from "@/lib/brand";
import { browserMessagesConfigured } from "@/lib/browser-messages/config";
import { endLostBrowsers } from "@/lib/browser-messages/devices";
import { BROWSER_WORDS } from "@/lib/browser-messages/words";
import { db } from "@/lib/db";
import type { NewReminder } from "@/lib/email/outbox";
import { firstOwnLink } from "@/lib/email/layout";
import { whoGets } from "@/lib/notices/choices";
import { type BrowserKind, isBrowserKind, type NoticeKind, patienceOf, ruleOf } from "@/lib/notices/kinds";
import { waitsUntil } from "@/lib/notices/quiet-hours";
import { personFor } from "@/lib/notices/settings";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { keptSince } from "@/lib/retention";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/**
 * Messages to browsers wait in `BrowserMessage` and are sent by the 15-minute sweep, like email in the outbox. `notify` queues one
 * with the notice it writes, and a reminder that has no notice is queued by the sweep.
 * Overview: docs/start-here/05-async-and-reliability.md, "Messages in the browser".
 */

/** To one person in 24 hours, on all devices together. */
export const BROWSER_DAILY_LIMIT = 12;
/** The part of it for what can wait, so that a busy chat leaves room for a class. */
export const PATIENT_BROWSER_LIMIT = 8;
const URGENT_KINDS: NoticeKind[] = ["class-change", "class-reminder"];

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
/** As in the outbox: the first wait is longer than a function can live. */
export const BROWSER_RETRY_MINUTES = [10, 30, 120] as const;
/** After an answer to somebody, where no timer says until when. */
const AFTERWARDS_MS = 30_000;
/** So many in a row are a service's or ours, not one browser's: the rest wait for the next run. */
const STOP_AFTER_FAILURES = 5;
/** Any constant: it only has to be the same for every claim. */
const CLAIM_LOCK = 26_004;
/** Where a click leads when a notice names no page. */
const NOTICES_PAGE = "/learn/notifications";

type NewMessage = Pick<Prisma.BrowserMessageCreateManyInput, "noticeId" | "reminder" | "aboutId" | "aboutAt"> & {
  userId: string;
  /** What it is about. One browser is told once per key. */
  key?: string | null;
  path?: string | null;
  usefulUntil: Date;
};

/** Queues a message for each browser of these people that allowed them, unless they switched the kind off. */
export async function queueBrowserMessages(
  kind: NoticeKind,
  messages: NewMessage[],
  client: Prisma.TransactionClient = db,
): Promise<number> {
  if (!browserMessagesConfigured() || ruleOf(kind, "BROWSER") === null || messages.length === 0) return 0;
  const browsers = await client.browserSubscription.findMany({
    where: { userId: { in: messages.map((m) => m.userId) } },
    select: { id: true, userId: true },
  });
  if (browsers.length === 0) return 0;
  const told = await whoGets(kind, "BROWSER", browsers.map((b) => b.userId), client);
  const now = new Date();
  const data = messages.flatMap(({ userId, key, path, ...message }) => {
    if (!told.has(userId) || message.usefulUntil <= now) return [];
    const about = { ...message, kind, key: key ?? randomUUID(), path: ownPath(path), nextAttemptAt: now };
    return browsers.filter((b) => b.userId === userId).map(({ id }) => ({ ...about, subscriptionId: id }));
  });
  if (data.length === 0) return 0;
  return (await client.browserMessage.createMany({ data, skipDuplicates: true })).count;
}

/** A page of ours, whatever a notice says. */
const ownPath = (path: string | null | undefined) => (path && /^\/(?:[^/\\]|$)/.test(path) ? path : NOTICES_PAGE);

/** Until when a message is of use: a day, or until the class it is about begins. */
export const browserUsefulUntil = (startsAt?: Date) =>
  new Date(Math.min(Date.now() + DAY, startsAt?.getTime() ?? Infinity));

/** For a reminder that is an email only. One that has a notice in the app got its message with that. */
export async function queueReminderMessages(
  reminder: string,
  kind: NoticeKind,
  reminders: NewReminder[],
): Promise<number> {
  if (ruleOf(kind, "APP") !== null) return 0;
  return queueBrowserMessages(
    kind,
    reminders.flatMap((r) => {
      if (!("userId" in r)) return [];
      const url = firstOwnLink(r.text, env.NEXT_PUBLIC_APP_URL);
      return {
        userId: r.userId,
        key: `${reminder}:${r.aboutId}:${r.aboutAt.toISOString()}`,
        path: url?.slice(env.NEXT_PUBLIC_APP_URL.length),
        usefulUntil: r.usefulUntil,
        reminder,
        aboutId: r.aboutId,
        aboutAt: r.aboutAt,
      };
    }),
  );
}

export type AskedReminder = { kind: string; aboutId: string; aboutAt: Date; userId: string };

/**
 * Loaded by the first run only, because `notify` brings this file into nearly every page. Runs at the same moment share it: in the
 * tests the second of two imports at once would get the real one in place of its stand-in.
 */
let pushModule: Promise<typeof import("@/lib/browser-messages/push")> | undefined;
const loadPush = () => (pushModule ??= import("@/lib/browser-messages/push"));

/**
 * Sends what is due, the most urgent first. Right before each one it asks what the person chose, whether they read the notice
 * already, whether a reminder is still true, and whether their quiet hours let it through.
 */
export async function sendBrowserMessages(
  stillTrue: (reminder: AskedReminder, at: Date) => Promise<boolean>,
  now = new Date(),
  /** Only what has this key, instead of with the next run. */
  only?: string,
  until: Until = Date.now() + AFTERWARDS_MS,
) {
  const results = { browserMessagesSent: 0, browsersEnded: 0 };
  if (!browserMessagesConfigured()) return results;
  const { push } = await loadPush();
  const startedAt = Date.now();
  const clock = () => new Date(now.getTime() + Date.now() - startedAt);
  const failures = createRunReporter("browser-messages");
  results.browsersEnded = await endLostBrowsers(now);
  await closeOverdue(now, failures);

  let failuresInARow = 0;
  while (!timeIsUp(until) && failuresInARow < STOP_AFTER_FAILURES) {
    const at = clock();
    const message = await db.browserMessage.findFirst({
      where: {
        status: "PENDING",
        attempts: { lt: BROWSER_RETRY_MINUTES.length },
        nextAttemptAt: { lte: at },
        usefulUntil: { gt: at },
        key: only,
      },
      orderBy: [{ usefulUntil: "asc" }, { id: "asc" }],
      include: { subscription: true, notice: { select: { readAt: true } } },
    });
    if (!message) break;
    const { subscription, notice, kind } = message;
    const { userId } = subscription;
    const wanted =
      isBrowserKind(kind) &&
      !notice?.readAt &&
      (await whoGets(kind, "BROWSER", [userId])).has(userId) &&
      (!message.reminder ||
        (await stillTrue(
          { kind: message.reminder, aboutId: message.aboutId!, aboutAt: message.aboutAt!, userId },
          at,
        )));
    if (!wanted) {
      await change(message, { status: "DROPPED" });
      continue;
    }
    const wait = waitsUntil(
      { usefulUntil: message.usefulUntil, patience: patienceOf(kind), forSummary: false },
      await personFor(userId),
      at,
    );
    if (wait) {
      await change(message, { nextAttemptAt: wait.until });
      continue;
    }
    if (!(await claim(message, userId, at))) continue;

    const answer = await push(subscription, payloadOf(message, kind), {
      usefulForSeconds: (message.usefulUntil.getTime() - at.getTime()) / 1_000,
      urgent: URGENT_KINDS.includes(kind),
    }).catch((err: unknown) => {
      failures.add("push-not-made", err, { id: message.id, kind });
      return "refused" as const;
    });
    failuresInARow = answer === "later" || answer === "refused" ? failuresInARow + 1 : 0;
    if (answer === "sent") {
      await db.$transaction([
        db.browserMessage.updateMany({ where: { id: message.id }, data: { status: "SENT" } }),
        db.browserSubscription.updateMany({ where: { id: subscription.id }, data: { lastOkAt: clock() } }),
      ]);
      results.browserMessagesSent += 1;
    } else if (answer === "gone") {
      // Its messages go with it.
      await db.browserSubscription.deleteMany({ where: { id: subscription.id } });
      results.browsersEnded += 1;
    } else if (answer === "refused") {
      await db.browserMessage.updateMany({ where: { id: message.id }, data: { status: "FAILED" } });
      failures.add("push-refused", new Error("the push service refused a message"), { id: message.id, kind });
    }
  }
  failures.flush();
  return results;
}

/** What `public/sw.js` shows. A second try carries the same tag, so the browser replaces the first instead of showing two. */
const payloadOf = (message: BrowserMessage, kind: BrowserKind) =>
  JSON.stringify({ title: BRAND.name, body: BROWSER_WORDS[kind], path: message.path, tag: message.id });

/** Changes the row as it was read, unless another run got to it first. */
const change = async (message: BrowserMessage, data: Prisma.BrowserMessageUpdateManyMutationInput) =>
  (
    await db.browserMessage.updateMany({
      where: { id: message.id, status: "PENDING", attempts: message.attempts, nextAttemptAt: message.nextAttemptAt },
      data,
    })
  ).count === 1;

/** Takes the message for this run. False when another run has it, or the person had enough today: then it is dropped. */
async function claim(message: BrowserMessage, userId: string, at: Date): Promise<boolean> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CLAIM_LOCK}::bigint)`;
    // One message on three devices is one.
    const today = await tx.browserMessage.findMany({
      where: {
        subscription: { is: { userId } },
        key: { not: message.key },
        lastAttemptAt: { gt: new Date(at.getTime() - DAY) },
      },
      distinct: ["key"],
      select: { kind: true },
    });
    const isUrgent = (kind: string) => (URGENT_KINDS as string[]).includes(kind);
    const full =
      today.length >= BROWSER_DAILY_LIMIT ||
      (!isUrgent(message.kind) && today.filter((m) => !isUrgent(m.kind)).length >= PATIENT_BROWSER_LIMIT);
    const { count } = await tx.browserMessage.updateMany({
      where: { id: message.id, status: "PENDING", attempts: message.attempts, nextAttemptAt: message.nextAttemptAt },
      data: full
        ? { status: "DROPPED" }
        : {
            attempts: { increment: 1 },
            lastAttemptAt: at,
            nextAttemptAt: new Date(at.getTime() + BROWSER_RETRY_MINUTES[message.attempts]! * MINUTE),
          },
    });
    return count === 1 && !full;
  });
}

/** Closes what can no longer be sent. What was tried in vain is a failure, and is reported. */
async function closeOverdue(now: Date, failures: ReturnType<typeof createRunReporter>) {
  await db.browserMessage.updateMany({
    where: { status: "PENDING", attempts: 0, usefulUntil: { lte: now } },
    data: { status: "DROPPED" },
  });
  const failed = await db.browserMessage.updateManyAndReturn({
    where: {
      status: "PENDING",
      attempts: { gt: 0 },
      nextAttemptAt: { lte: now },
      OR: [{ usefulUntil: { lte: now } }, { attempts: { gte: BROWSER_RETRY_MINUTES.length } }],
    },
    data: { status: "FAILED" },
    select: { id: true, kind: true, attempts: true },
  });
  for (const message of failed) failures.add("browser-message-failed", new Error("message not sent"), message);
}

/** Deletes messages whose time has long passed. */
export async function purgeBrowserMessages(now = new Date()): Promise<number> {
  const { count } = await db.browserMessage.deleteMany({
    where: { usefulUntil: { lt: keptSince("browserMessages", now) } },
  });
  return count;
}
