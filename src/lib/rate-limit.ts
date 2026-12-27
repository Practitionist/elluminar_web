import "server-only";

import { Ratelimit, type Duration } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

import { env } from "@/env";
import {
  captureExceptionThrottled,
  captureMessageThrottled,
} from "@/lib/observability/throttled-capture";

/**
 * Per-action rate limits for server actions (issue old#65), applied by the
 * `rateLimit(policy)` middleware in `src/lib/safe-action.ts`. Auth endpoints
 * have their own limiter in better-auth (`src/lib/auth/index.ts`); both use
 * the same Upstash Redis.
 *
 * Limits are conservative on purpose: they stop scripted abuse (card testing
 * through checkout, coupon or upload spam) and should never be felt by a
 * person clicking. Each policy is a sliding window per caller.
 */
export const ACTION_RATE_LIMITS = {
  checkout: { requests: 10, window: "10 m" },
  "checkout-confirm": { requests: 30, window: "10 m" },
  subscribe: { requests: 5, window: "10 m" },
  "subscribe-confirm": { requests: 30, window: "10 m" },
  "refund-request": { requests: 10, window: "1 h" },
  "cart-add": { requests: 60, window: "1 m" },
  // Low enough that codes cannot be guessed by trying them.
  "coupon-preview": { requests: 15, window: "10 m" },
  "coupon-create": { requests: 30, window: "1 h" },
  "upload-presign": { requests: 60, window: "10 m" },
  "video-upload": { requests: 30, window: "1 h" },
  // An open editor asks every 10 seconds while a video is being prepared.
  "video-status": { requests: 120, window: "10 m" },
  "video-playback": { requests: 60, window: "10 m" },
  // Per address, so a class behind one connection has to fit.
  "lesson-preview": { requests: 120, window: "10 m" },
  "discussion-post": { requests: 20, window: "10 m" },
  "review-save": { requests: 20, window: "1 h" },
  "portfolio-save": { requests: 40, window: "1 h" },
  "review-report": { requests: 10, window: "1 d" },
  // One for each page opened and each hour on it.
  "chat-connect": { requests: 60, window: "10 m" },
  "chat-report": { requests: 10, window: "1 h" },
  // Sends mail to an address the caller typed; `COPIES_PER_ADDRESS` is the cap that holds without Redis.
  complaint: { requests: 5, window: "1 h" },
  // Sends mail to an address the caller typed too; the caps without Redis are the shares in `src/lib/email/outbox.ts`.
  "notify-me": { requests: 10, window: "1 h" },
  "complaint-status": { requests: 20, window: "10 m" },
  // `COPIES_PER_DAY` is the cap that holds without Redis.
  "data-copy": { requests: 5, window: "1 h" },
  "data-erasure": { requests: 10, window: "1 h" },
  "tenant-application": { requests: 5, window: "1 h" },
  // These send mail to addresses the caller typed, so they also count per organization
  // (`perOrganization`). `INVITATIONS_PER_DAY` is the cap that holds without Redis.
  "roster-import": { requests: 10, window: "1 h" },
  "member-invite": { requests: 30, window: "1 h" },
} as const satisfies Record<string, { requests: number; window: Duration }>;

export type RateLimitPolicy = keyof typeof ACTION_RATE_LIMITS;

export type RateLimitVerdict = { ok: true } | { ok: false; retryAfterSeconds: number };

/**
 * A limiter round trip that takes longer than this is abandoned and the call
 * is let through. Upstash resolves its own timeout as a pass (`reason:
 * "timeout"`), so a slow Redis costs at most this much latency.
 */
const LIMITER_TIMEOUT_MS = 800;

/** Missing configuration is reported at most hourly per instance. */
const CONFIG_REPORT_WINDOW_MS = 60 * 60_000;

let redis: Redis | null = null;
const limiters = new Map<RateLimitPolicy, Ratelimit>();

function limiterFor(policy: RateLimitPolicy): Ratelimit | null {
  if (!env.UPSTASH_REDIS_REST_URL || !env.UPSTASH_REDIS_REST_TOKEN) return null;
  redis ??= new Redis({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN });
  let limiter = limiters.get(policy);
  if (!limiter) {
    const { requests, window } = ACTION_RATE_LIMITS[policy];
    limiter = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(requests, window),
      prefix: `rl:action:${policy}`,
      timeout: LIMITER_TIMEOUT_MS,
    });
    limiters.set(policy, limiter);
  }
  return limiter;
}

/** Seconds until the window admits the caller again, at least 1. */
export function retryAfterSeconds(resetAtMs: number, nowMs = Date.now()) {
  if (!Number.isFinite(resetAtMs)) return 1;
  return Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000));
}

/**
 * One check against `policy` for `identity` (`user:<id>`, `org:<id>` or `ip:<address>`).
 *
 * Fails open. A rate limit is abuse protection, not authorisation: refusing
 * every checkout because Redis is slow or down would be a self-inflicted
 * outage. So no configuration (local development), no identity, a timeout or
 * an error all let the call through — and, outside local development, are
 * reported through the Sentry throttle so a limiter that is silently off gets
 * noticed.
 */
export async function checkRateLimit(
  policy: RateLimitPolicy,
  identity: string | null,
): Promise<RateLimitVerdict> {
  const report = env.NODE_ENV === "production";
  const limiter = limiterFor(policy);
  if (!limiter) {
    if (report) {
      captureMessageThrottled(
        "rate-limit:unconfigured",
        "server-action rate limits are off: UPSTASH_REDIS_REST_URL/TOKEN unset",
        { level: "warning", tags: { area: "rate-limit" } },
        CONFIG_REPORT_WINDOW_MS,
      );
    }
    return { ok: true };
  }
  if (!identity) {
    if (report) {
      captureMessageThrottled(
        "rate-limit:no-identity",
        "rate-limited action called with no user and no trusted client IP",
        { level: "warning", tags: { area: "rate-limit", policy } },
        CONFIG_REPORT_WINDOW_MS,
      );
    }
    return { ok: true };
  }
  try {
    const result = await limiter.limit(identity);
    if (result.reason === "timeout") {
      captureMessageThrottled("rate-limit:timeout", "rate limiter timed out; call let through", {
        level: "warning",
        tags: { area: "rate-limit" },
      });
    }
    return result.success
      ? { ok: true }
      : { ok: false, retryAfterSeconds: retryAfterSeconds(result.reset) };
  } catch (err) {
    captureExceptionThrottled("rate-limit:unavailable", err, {
      level: "warning",
      tags: { area: "rate-limit" },
    });
    return { ok: true };
  }
}
