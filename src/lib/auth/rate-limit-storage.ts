import type { BetterAuthOptions } from "better-auth";
import { Redis } from "@upstash/redis";

import { env } from "@/env";
import { captureExceptionThrottled } from "@/lib/observability/throttled-capture";

type RateLimitStorage = NonNullable<NonNullable<BetterAuthOptions["rateLimit"]>["customStorage"]>;
type Consume = NonNullable<RateLimitStorage["consume"]>;

const KEY_PREFIX = "rl:auth:";
/** The longest a slow Redis may hold up a sign-in. */
const REDIS_TIMEOUT_MS = 800;
const MAX_LOCAL_KEYS = 10_000;

/** A fixed-window counter in this server instance's memory. */
function createLocalCounter(): Consume {
  const windows = new Map<string, { count: number; endsAt: number }>();
  return async (key, rule) => {
    const now = Date.now();
    let current = windows.get(key);
    if (!current || now >= current.endsAt) {
      windows.delete(key);
      if (windows.size >= MAX_LOCAL_KEYS) windows.delete(windows.keys().next().value!);
      current = { count: 0, endsAt: now + rule.window * 1000 };
      windows.set(key, current);
    }
    current.count += 1;
    return current.count <= rule.max
      ? { allowed: true, retryAfter: null }
      : { allowed: false, retryAfter: Math.ceil((current.endsAt - now) / 1000) };
  };
}

/**
 * Counters for better-auth's rate limiter, in Upstash Redis when it is configured so a
 * limit holds across server instances. Redis holds nothing else: sessions and
 * verification tokens are in Postgres.
 *
 * When Redis is missing, slow or refusing commands, every auth endpoint is counted in
 * this instance's memory with the same limits. So no endpoint is closed by an outage,
 * and the ones that guess at a secret (sign-in, two-factor, password reset) are never
 * left unlimited; the limit is only looser by the number of running instances.
 */
export function createAuthRateLimitStorage(): RateLimitStorage {
  const countLocally = createLocalCounter();
  const redis =
    env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
      ? new Redis({
          url: env.UPSTASH_REDIS_REST_URL,
          token: env.UPSTASH_REDIS_REST_TOKEN,
          retry: false,
          signal: () => AbortSignal.timeout(REDIS_TIMEOUT_MS),
        })
      : null;

  return {
    // better-auth calls only `consume` when it is present; its type still asks for these.
    get: async () => null,
    set: async () => undefined,
    consume: async (key, rule) => {
      if (!redis) return countLocally(key, rule);
      try {
        const [count] = await redis
          .pipeline()
          .incr(KEY_PREFIX + key)
          .expire(KEY_PREFIX + key, rule.window, "NX")
          .exec<[number, number]>();
        if (typeof count !== "number") throw new Error("rate-limit counter returned no number");
        return count <= rule.max
          ? { allowed: true, retryAfter: null }
          : { allowed: false, retryAfter: rule.window };
      } catch (err) {
        captureExceptionThrottled("auth-rate-limit:unavailable", err, {
          level: "warning",
          tags: { area: "auth-rate-limit" },
        });
        return countLocally(key, rule);
      }
    },
  };
}
