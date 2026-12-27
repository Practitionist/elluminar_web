import { describe, expect, it } from "vitest";

import { cartFingerprint, cartSummary } from "@/lib/commerce/cart-summary";
import { COUPON_NOT_FOR_THIS_CART, couponProblem } from "@/lib/commerce/coupon-problem";
import { computeCartTotals } from "@/lib/commerce/totals";
import { priceDisplay } from "@/lib/ui/price";

// Every amount and rate here is invented.
const NOW = new Date("2027-01-10T00:00:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const open = {
  startsAt: null,
  endsAt: null,
  minSubtotalMinor: null,
  maxRedemptions: null,
  maxPerUser: 1,
};
const use = { baseMinor: 10_000n, discountMinor: 5_000n, usedByAll: 0, usedByUser: 0 };

describe("couponProblem", () => {
  it("is null for a coupon that applies, up to its last use", () => {
    expect(couponProblem(open, use, NOW)).toBeNull();
    expect(couponProblem({ ...open, maxRedemptions: 2 }, { ...use, usedByAll: 1 }, NOW)).toBeNull();
  });

  it("gives a clear reason when the coupon covers something in the cart", () => {
    expect(couponProblem({ ...open, endsAt: day(-1) }, use, NOW)).toContain("expired");
    expect(couponProblem(open, { ...use, usedByUser: 1 }, NOW)).toContain("already used");
    expect(couponProblem({ ...open, maxRedemptions: 2 }, { ...use, usedByAll: 2 }, NOW)).toContain(
      "reached its limit",
    );
    expect(couponProblem({ ...open, minSubtotalMinor: 20_000n }, use, NOW)).toContain("₹200");
  });

  it("says the same as for an unknown code when it covers nothing in the cart", () => {
    const nothing = { ...use, baseMinor: 0n, discountMinor: 0n, usedByAll: 9, usedByUser: 9 };
    for (const coupon of [open, { ...open, endsAt: day(-1) }, { ...open, maxRedemptions: 1 }]) {
      expect(couponProblem(coupon, nothing, NOW)).toBe(COUPON_NOT_FOR_THIS_CART);
    }
    expect(couponProblem({ ...open, startsAt: day(1) }, use, NOW)).toBe(COUPON_NOT_FOR_THIS_CART);
    expect(couponProblem(open, { ...use, discountMinor: 0n }, NOW)).toBe(COUPON_NOT_FOR_THIS_CART);
  });
});

describe("cartSummary", () => {
  const summary = (amounts: bigint[], percentBps: number | null) => {
    const totals = computeCartTotals({
      lines: amounts.map((unitAmountMinor, i) => ({
        cartItemId: `${i}`,
        itemType: "COURSE" as const,
        unitAmountMinor,
      })),
      coupon: percentBps ? { discountType: "PERCENT", percentBps } : null,
      gstRateBps: 0,
    });
    return cartSummary(
      { ...totals, coupon: percentBps ? { code: "SAVE" } : null, appliedEntitlement: false },
      [],
    );
  };

  it("shows the old total, the discount and the new total", () => {
    expect(summary([30_000n, 10_000n], 2_500)).toMatchObject({
      coupon: { code: "SAVE", totalBefore: "₹400", discount: "₹100" },
      discount: null,
      tax: null,
      total: "₹300",
      free: false,
    });
  });

  it("is free only at exactly zero", () => {
    expect(summary([30_000n], 10_000)).toMatchObject({ total: "₹0", free: true });
    expect(summary([30_000n], 9_999).free).toBe(false);
    expect(summary([0n], null)).toMatchObject({ coupon: null, free: true });
  });
});

describe("cartFingerprint", () => {
  const line = (cartItemId: string, unitAmountMinor: bigint) => ({
    cartItemId,
    unitAmountMinor,
    entitlementDiscountMinor: 0n,
    couponDiscountMinor: 0n,
  });
  const cart = [line("a", 30_000n), line("b", 10_000n)];
  const original = cartFingerprint(cart);

  it("stays the same with a coupon, and in any order", () => {
    const discounted = cart.map((l) => ({ ...l, couponDiscountMinor: 5_000n }));
    expect(cartFingerprint(discounted.reverse())).toBe(original);
  });

  it("changes when an item is added, removed, swapped or priced differently", () => {
    for (const changed of [
      [...cart, line("c", 0n)],
      [cart[0]!],
      [cart[0]!, line("c", 10_000n)],
      [cart[0]!, line("b", 9_999n)],
      [cart[0]!, { ...cart[1]!, entitlementDiscountMinor: 1n }],
    ]) {
      expect(cartFingerprint(changed)).not.toBe(original);
    }
  });
});

describe("priceDisplay", () => {
  it("does not call something without a price free", () => {
    expect(priceDisplay(null).isFree).toBe(false);
    expect(priceDisplay({ amountMinor: 0n })).toEqual({ label: "Free", isFree: true });
  });
});
