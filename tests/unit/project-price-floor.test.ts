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
const tx = (rates = RATES) =>
  ({
    mentorFeeRate: { findMany: async () => rates },
  }) as never;
const sprint = { tier: "SPRINT" as const, defenseRequired: false };
const capstone = { tier: "CAPSTONE" as const, defenseRequired: true };
const version = { includedReviews: 2 };

beforeEach(() => {
  resetThrottleForTests();
  vi.clearAllMocks();
});

describe("the lowest price of a project", () => {
  it("covers every included review, the last at the final fee, and the defense twice if there is one", () => {
    const fees = { checkpointFeeMinor: 100n, finalFeeMinor: 200n };
    expect(mentorFeeBudgetMinor({ ...fees, defenseFeeMinor: null }, 2)).toBe(300n);
    expect(mentorFeeBudgetMinor({ ...fees, defenseFeeMinor: 300n }, 4)).toBe(1_100n);
  });

  it("is allowed exactly at the budget and refused one paisa below", async () => {
    const budget = 300n;
    expect(await projectNetBlocker(tx(), sprint, version, budget)).toBeNull();
    expect(await projectNetBlocker(tx(), sprint, version, budget - 1n)).toBe("too-low");
    expect(await projectNetBlocker(tx(), capstone, version, budget)).toBe("too-low");
    // Its defense can be repeated once.
    expect(await projectNetBlocker(tx(), capstone, version, budget + 599n)).toBe("too-low");
    expect(await projectNetBlocker(tx(), capstone, version, budget + 600n)).toBeNull();
    // One more review costs one more step fee.
    const bigger = { includedReviews: 3 };
    expect(await projectNetBlocker(tx(), sprint, bigger, budget + 99n)).toBe("too-low");
    expect(await projectNetBlocker(tx(), sprint, bigger, budget + 100n)).toBeNull();
  });

  it("a free project is always refused", async () => {
    expect(await projectNetBlocker(tx(), sprint, version, 0n)).toBe("too-low");
  });

  it("with a missing rate nothing is sold, and staff are told", async () => {
    const missing = tx([rate("MENTOR_CHECKPOINT", 100n)]);
    expect(await projectNetBlocker(missing, sprint, version, 1_000_000n)).toBe("no-rates");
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
