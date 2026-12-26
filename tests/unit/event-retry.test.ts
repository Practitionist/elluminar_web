import { describe, expect, it } from "vitest";

import {
  isExhausted,
  MAX_EVENT_ATTEMPTS,
  RETRY_AFTER_MINUTES,
  retryDueWhere,
} from "@/lib/commerce/event-retry";

describe("webhook event retry schedule", () => {
  it("has a wait for every attempt count short of the limit, and they only grow", () => {
    expect(RETRY_AFTER_MINUTES).toHaveLength(MAX_EVENT_ATTEMPTS - 1);
    for (let i = 1; i < RETRY_AFTER_MINUTES.length; i++) {
      expect(RETRY_AFTER_MINUTES[i]).toBeGreaterThan(RETRY_AFTER_MINUTES[i - 1]);
    }
  });

  it("starts ten minutes after first receipt and runs out after about a day and a half", () => {
    expect(RETRY_AFTER_MINUTES[0]).toBe(10);
    expect(RETRY_AFTER_MINUTES.at(-1)).toBe(36 * 60);
  });

  it("builds one age cut-off per attempt count, never one for an exhausted event", () => {
    const now = new Date("2026-11-11T12:00:00Z");
    const where = retryDueWhere(now);
    expect(where.OR).toHaveLength(MAX_EVENT_ATTEMPTS - 1);
    expect(where.OR[0]).toEqual({
      attempts: 1,
      receivedAt: { lt: new Date("2026-11-11T11:50:00Z") },
    });
    expect(where.OR.map((clause) => clause.attempts)).not.toContain(MAX_EVENT_ATTEMPTS);
  });

  it("calls an event exhausted at the limit", () => {
    expect(isExhausted(MAX_EVENT_ATTEMPTS - 1)).toBe(false);
    expect(isExhausted(MAX_EVENT_ATTEMPTS)).toBe(true);
  });
});
