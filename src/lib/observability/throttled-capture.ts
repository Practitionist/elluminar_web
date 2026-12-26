import * as Sentry from "@sentry/nextjs";

/**
 * Sentry quota discipline. One failing job or one anonymous caller must not be
 * able to send an event per request: a webhook hammered with bad signatures, or
 * a sweep whose every item fails the same way, carries no new information after
 * the first event, only cost. (The sibling Familiarise app lost Sentry for four
 * weeks to exactly that.)
 *
 * The throttle is in memory, per server instance. That is deliberate and
 * enough: the goal is bounding volume, not exact counting, and a shared store
 * would be one more thing that can be down at the moment we most need to
 * report. N warm instances can each send one event per window.
 *
 * Keys must be low-cardinality (an area and an operation, an event type) —
 * never a caller-supplied value, or an attacker mints a fresh window per
 * request. The map is capped as a backstop.
 */

export type CaptureContext = {
  level?: "fatal" | "error" | "warning" | "info";
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
  fingerprint?: string[];
};

const DEFAULT_WINDOW_MS = 10 * 60_000;
const MAX_KEYS = 500;

type Window = { sentAt: number; suppressed: number };
const windows = new Map<string, Window>();

/**
 * The throttle decision on its own, so it can be tested without Sentry.
 * Returns how many events were suppressed since the last one sent, or null
 * when this one must be suppressed too.
 */
export function admit(key: string, now = Date.now(), windowMs = DEFAULT_WINDOW_MS): number | null {
  const current = windows.get(key);
  if (current && now - current.sentAt < windowMs) {
    current.suppressed += 1;
    return null;
  }
  const suppressed = current?.suppressed ?? 0;
  windows.delete(key);
  if (windows.size >= MAX_KEYS) {
    // Oldest first: Map iteration follows insertion order.
    windows.delete(windows.keys().next().value!);
  }
  windows.set(key, { sentAt: now, suppressed: 0 });
  return suppressed;
}

function withSuppressed(context: CaptureContext, key: string, suppressed: number): CaptureContext {
  return {
    ...context,
    tags: { ...context.tags, throttleKey: key },
    extra: { ...context.extra, suppressedSinceLastReport: suppressed },
  };
}

/** `Sentry.captureException`, at most once per `key` per window. Returns whether it was sent. */
export function captureExceptionThrottled(
  key: string,
  error: unknown,
  context: CaptureContext = {},
  windowMs = DEFAULT_WINDOW_MS,
): boolean {
  const suppressed = admit(key, Date.now(), windowMs);
  if (suppressed === null) return false;
  Sentry.captureException(error, withSuppressed(context, key, suppressed));
  return true;
}

/** `Sentry.captureMessage`, at most once per `key` per window. Returns whether it was sent. */
export function captureMessageThrottled(
  key: string,
  message: string,
  context: CaptureContext = {},
  windowMs = DEFAULT_WINDOW_MS,
): boolean {
  const suppressed = admit(key, Date.now(), windowMs);
  if (suppressed === null) return false;
  Sentry.captureMessage(message, withSuppressed(context, key, suppressed));
  return true;
}

/** Test-only: forget every window. */
export function resetThrottleForTests() {
  windows.clear();
}

const SAMPLE_SIZE = 10;

type Bucket = {
  first: unknown;
  count: number;
  sample: Array<Record<string, unknown>>;
  level: CaptureContext["level"];
};

/**
 * Collects per-item failures during one sweep run so the run costs one Sentry
 * event per failing operation, however many items failed. The event carries
 * the count and the first few items' ids; the rows themselves are the record.
 */
export function createRunReporter(area: string) {
  const buckets = new Map<string, Bucket>();
  return {
    add(
      op: string,
      error: unknown,
      context: Record<string, unknown> = {},
      level: CaptureContext["level"] = "error",
    ) {
      const bucket = buckets.get(op);
      if (bucket) {
        bucket.count += 1;
        if (bucket.sample.length < SAMPLE_SIZE) bucket.sample.push(context);
        // The loudest level among the failures is the run's level.
        if (level === "error" || level === "fatal") bucket.level = level;
        return;
      }
      buckets.set(op, { first: error, count: 1, sample: [context], level });
    },
    /** Sends one event per operation that failed, then resets. */
    flush() {
      for (const [op, bucket] of buckets) {
        Sentry.captureException(bucket.first, {
          level: bucket.level,
          tags: { area, op },
          fingerprint: [area, op],
          extra: { failures: bucket.count, sample: bucket.sample },
        });
      }
      buckets.clear();
    },
  };
}
