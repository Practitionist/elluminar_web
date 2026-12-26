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
