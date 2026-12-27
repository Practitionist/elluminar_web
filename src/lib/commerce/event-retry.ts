import type { Prisma } from "@/generated/prisma/client";

/**
 * When the sweeper retries a failed webhook event. Pure, so the schedule is
 * testable without a database.
 *
 * Every attempt counts — Razorpay's own redeliveries (the route increments
 * `attempts`) and the sweeper's (it claims the row by incrementing them). An
 * event with N attempts behind it is retried once it is at least
 * `RETRY_AFTER_MINUTES[N - 1]` old, so a transient outage is ridden out over
 * about a day and a half instead of twelve attempts in two hours. The table is
 * keyed on the age of the event (its first receipt); `lastAttemptedAt` is
 * recorded for operators but does not drive the schedule.
 */
export const MAX_EVENT_ATTEMPTS = 12;

/** Minimum age, in minutes since first receipt, before attempt N + 1. Index N - 1. */
export const RETRY_AFTER_MINUTES = [
  10, 30, 60, 120, 240, 480, 720, 1080, 1440, 1800, 2160,
] as const;

/** The `where` fragment selecting events whose next retry is due at `now`. */
export function retryDueWhere(now: Date) {
  return {
    OR: RETRY_AFTER_MINUTES.map((minutes, index) => ({
      attempts: index + 1,
      receivedAt: { lt: new Date(now.getTime() - minutes * 60_000) },
    })),
  };
}

/** True once an event has had its last attempt. */
export function isExhausted(attempts: number) {
  return attempts >= MAX_EVENT_ATTEMPTS;
}

/** Starts the stored error of a failure that no retry can fix. */
export const PERMANENT_PREFIX = "PERMANENT: ";

const HOUR_MS = 3_600_000;

/** Failed for good: no retry can fix it, or every try was used. One whose last try broke off an hour ago counts too. */
export const failedForGoodWhere = (now = new Date()) =>
  ({
    provider: "RAZORPAY",
    signatureValid: true,
    OR: [
      { status: "FAILED", error: { startsWith: PERMANENT_PREFIX } },
      { status: "FAILED", attempts: { gte: MAX_EVENT_ATTEMPTS } },
      {
        status: "PROCESSING",
        attempts: { gte: MAX_EVENT_ATTEMPTS },
        lastAttemptedAt: { lt: new Date(now.getTime() - HOUR_MS) },
      },
    ],
  }) satisfies Prisma.WebhookEventWhereInput;
