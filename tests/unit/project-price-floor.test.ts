import * as Sentry from "@sentry/nextjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

import {
  mentorFeeBudgetMinor,
  PRICE_FLOOR_SELLER_MESSAGE,
  PROJECT_COUPON_REFUSED,
  PROJECT_PRICE_REFUSED,
  projectNetBlocker,
} from "@/lib/commerce/project-price-floor";
import { REVIEW_ATTEMPTS_PER_MILESTONE } from "@/lib/learning/review-rounds";
import { resetThrottleForTests } from "@/lib/observability/throttled-capture";

const rate = (
  reviewKind: "MENTOR_CHECKPOINT" | "MENTOR_FINAL" | "DEFENSE",
  amountMinor: bigint,
) => ({
  reviewKind,
  amountMinor,
  currency: "INR",
});
const RATES = [rate("MENTOR_CHECKPOINT", 100n), rate("MENTOR_FINAL", 200n), rate("DEFENSE", 300n)];
const tx = (rates = RATES, milestones = 3) =>
  ({
    milestone: { count: async () => milestones },
    mentorFeeRate: { findMany: async () => rates },
  }) as never;
const sprint = { id: "p", tier: "SPRINT" as const, defenseRequired: false };
const capstone = { id: "p", tier: "CAPSTONE" as const, defenseRequired: true };
const reviews = (milestones: number) => BigInt(milestones * REVIEW_ATTEMPTS_PER_MILESTONE) * 100n;

beforeEach(() => {
  resetThrottleForTests();
  vi.clearAllMocks();
});

describe("the lowest price of a project", () => {
  it("covers every allowed review, the final verdict and the defense if there is one", () => {
    const fees = { checkpointFeeMinor: 100n, finalFeeMinor: 200n };
    expect(mentorFeeBudgetMinor({ ...fees, defenseFeeMinor: null }, 3)).toBe(reviews(3) + 200n);
    expect(mentorFeeBudgetMinor({ ...fees, defenseFeeMinor: 300n }, 3)).toBe(reviews(3) + 500n);
  });

  it("is allowed exactly at the budget and refused one paisa below", async () => {
    const budget = reviews(3) + 200n;
    expect(await projectNetBlocker(tx(), sprint, budget)).toBeNull();
    expect(await projectNetBlocker(tx(), sprint, budget - 1n)).toBe("too-low");
    expect(await projectNetBlocker(tx(), capstone, budget)).toBe("too-low");
  });

  it("a free project is always refused", async () => {
    expect(await projectNetBlocker(tx(RATES, 0), sprint, 0n)).toBe("too-low");
  });

  it("with a missing rate nothing is sold, and staff are told", async () => {
    const missing = tx([rate("MENTOR_CHECKPOINT", 100n)]);
    expect(await projectNetBlocker(missing, sprint, 1_000_000n)).toBe("no-rates");
    expect(Sentry.captureException).toHaveBeenCalledOnce();
  });

  it("no message says anything about fees or amounts", () => {
    for (const text of [
      ...Object.values(PRICE_FLOOR_SELLER_MESSAGE),
      PROJECT_PRICE_REFUSED,
      PROJECT_COUPON_REFUSED,
    ]) {
      expect(text).not.toMatch(/\bfees?\b|\d|₹/i);
    }
  });
});
