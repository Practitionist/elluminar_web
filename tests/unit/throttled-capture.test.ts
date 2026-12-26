import { beforeEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock("@sentry/nextjs", () => sentry);

import {
  admit,
  captureExceptionThrottled,
  captureMessageThrottled,
  createRunReporter,
  resetThrottleForTests,
} from "@/lib/observability/throttled-capture";

beforeEach(() => {
  resetThrottleForTests();
  sentry.captureException.mockReset();
  sentry.captureMessage.mockReset();
});

describe("admit", () => {
  it("lets the first event of a key through and holds the rest of the window", () => {
    expect(admit("k", 0, 1000)).toBe(0);
    expect(admit("k", 10, 1000)).toBeNull();
    expect(admit("k", 999, 1000)).toBeNull();
  });

  it("carries the suppressed count on the next event after the window", () => {
    admit("k", 0, 1000);
    admit("k", 1, 1000);
    admit("k", 2, 1000);
    expect(admit("k", 1000, 1000)).toBe(2);
    expect(admit("k", 1001, 1000)).toBeNull();
  });

  it("keeps keys apart, so one noisy source cannot silence another", () => {
    admit("a", 0, 1000);
    expect(admit("b", 1, 1000)).toBe(0);
  });
});

describe("throttled capture", () => {
  it("sends one Sentry event per key per window, tagged with what it stood for", () => {
    for (let i = 0; i < 50; i++) {
      captureMessageThrottled("webhook:bad-signature", "bad signature", { level: "warning" });
    }
    expect(sentry.captureMessage).toHaveBeenCalledTimes(1);
    const [, context] = sentry.captureMessage.mock.calls[0];
    expect(context.tags.throttleKey).toBe("webhook:bad-signature");
    expect(context.extra.suppressedSinceLastReport).toBe(0);
  });

  it("reports whether it sent", () => {
    expect(captureExceptionThrottled("x", new Error("1"))).toBe(true);
    expect(captureExceptionThrottled("x", new Error("2"))).toBe(false);
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });
});

describe("createRunReporter", () => {
  it("turns a run's failures into one event per operation with a count and a sample", () => {
    const reporter = createRunReporter("refund-sweep");
    for (let i = 0; i < 25; i++) {
      reporter.add(
        "provider-outcome-unknown",
        new Error("ETIMEDOUT"),
        { refundId: `r${i}` },
        "warning",
      );
    }
    reporter.add("finalise-failed", new Error("db"), { refundId: "x" });
    expect(sentry.captureException).not.toHaveBeenCalled();

    reporter.flush();
    expect(sentry.captureException).toHaveBeenCalledTimes(2);
    const [, context] = sentry.captureException.mock.calls[0];
    expect(context.tags).toEqual({ area: "refund-sweep", op: "provider-outcome-unknown" });
    expect(context.extra.failures).toBe(25);
    expect(context.extra.sample).toHaveLength(10);
    expect(context.level).toBe("warning");

    reporter.flush();
    expect(sentry.captureException).toHaveBeenCalledTimes(2);
  });

  it("raises the level to error if any failure in the bucket is an error", () => {
    const reporter = createRunReporter("reconcile");
    reporter.add("op", new Error("a"), {}, "warning");
    reporter.add("op", new Error("b"), {}, "error");
    reporter.flush();
    expect(sentry.captureException.mock.calls[0][1].level).toBe("error");
  });
});
