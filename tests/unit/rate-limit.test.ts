import { beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  UPSTASH_REDIS_REST_URL: undefined as string | undefined,
  UPSTASH_REDIS_REST_TOKEN: undefined as string | undefined,
  NODE_ENV: "production",
}));
const limit = vi.hoisted(() => vi.fn());
const sentry = vi.hoisted(() => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

vi.mock("@/env", () => ({ env }));
vi.mock("@sentry/nextjs", () => sentry);
vi.mock("@upstash/redis", () => ({ Redis: class {} }));
vi.mock("@upstash/ratelimit", () => {
  class Ratelimit {
    static slidingWindow = () => ({});
    limit = limit;
  }
  return { Ratelimit };
});

import { checkRateLimit, retryAfterSeconds } from "@/lib/rate-limit";
import { resetThrottleForTests } from "@/lib/observability/throttled-capture";

beforeEach(() => {
  resetThrottleForTests();
  limit.mockReset();
  sentry.captureException.mockReset();
  sentry.captureMessage.mockReset();
  env.UPSTASH_REDIS_REST_URL = "https://redis.example";
  env.UPSTASH_REDIS_REST_TOKEN = "token";
  env.NODE_ENV = "production";
});

describe("checkRateLimit", () => {
  it("refuses over the limit, with the wait until the window admits again", async () => {
    limit.mockResolvedValue({ success: false, reset: Date.now() + 42_000 });
    const verdict = await checkRateLimit("checkout", "user:u1");
    expect(verdict.ok).toBe(false);
    if (verdict.ok) return;
    expect(verdict.retryAfterSeconds).toBeGreaterThanOrEqual(41);
    expect(verdict.retryAfterSeconds).toBeLessThanOrEqual(42);
    expect(limit).toHaveBeenCalledWith("user:u1");
  });

  it("lets a call within the limit through", async () => {
    limit.mockResolvedValue({ success: true, reset: 0 });
    expect(await checkRateLimit("checkout", "ip:203.0.113.7")).toEqual({ ok: true });
  });

  it("fails open when Redis errors, and reports once however often it fails", async () => {
    limit.mockRejectedValue(new Error("ECONNREFUSED"));
    for (let i = 0; i < 20; i++) {
      expect(await checkRateLimit("cart-add", "user:u1")).toEqual({ ok: true });
    }
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it("fails open on the limiter's own timeout and reports it", async () => {
    limit.mockResolvedValue({ success: true, reset: 0, reason: "timeout" });
    expect(await checkRateLimit("checkout", "user:u1")).toEqual({ ok: true });
    expect(sentry.captureMessage).toHaveBeenCalledTimes(1);
  });

  it("is off without Upstash: silent in development, reported once in production", async () => {
    env.UPSTASH_REDIS_REST_URL = undefined;
    env.NODE_ENV = "development";
    expect(await checkRateLimit("checkout", "user:u1")).toEqual({ ok: true });
    expect(sentry.captureMessage).not.toHaveBeenCalled();

    env.NODE_ENV = "production";
    await checkRateLimit("checkout", "user:u1");
    await checkRateLimit("checkout", "user:u1");
    expect(sentry.captureMessage).toHaveBeenCalledTimes(1);
    expect(limit).not.toHaveBeenCalled();
  });

  it("lets a caller with no user and no trusted IP through rather than share one bucket", async () => {
    expect(await checkRateLimit("cart-add", null)).toEqual({ ok: true });
    expect(limit).not.toHaveBeenCalled();
  });
});

describe("retryAfterSeconds", () => {
  it("rounds up and never says zero", () => {
    expect(retryAfterSeconds(10_500, 10_000)).toBe(1);
    expect(retryAfterSeconds(12_001, 10_000)).toBe(3);
    expect(retryAfterSeconds(5_000, 10_000)).toBe(1);
    expect(retryAfterSeconds(Number.NaN)).toBe(1);
  });
});
