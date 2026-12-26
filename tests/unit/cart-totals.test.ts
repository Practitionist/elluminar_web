import { describe, expect, it } from "vitest";

import { computeCartTotals, type PricedLineInput } from "@/lib/commerce/totals";
import { learnerEntitlementsSchema } from "@/lib/validation/entitlements";

const GST = 1800;
// Amounts and discount rates below are illustrative, not prices or plan terms.

const course = (id: string, amount: bigint): PricedLineInput => ({
  cartItemId: id,
  itemType: "COURSE",
  unitAmountMinor: amount,
});
const capstone = (id: string, amount: bigint): PricedLineInput => ({
  cartItemId: id,
  itemType: "PROJECT",
  projectTier: "CAPSTONE",
  unitAmountMinor: amount,
});

describe("computeCartTotals", () => {
  it("charges list price with no entitlements or coupon", () => {
    const t = computeCartTotals({
      lines: [course("a", 100_000n)],
      gstRateBps: GST,
    });
    expect(t.subtotalMinor).toBe(100_000n);
    expect(t.discountMinor).toBe(0n);
    expect(t.totalMinor).toBe(100_000n);
    // 18% GST extracted from inclusive price
    expect(t.lines[0].taxableMinor + t.lines[0].taxMinor).toBe(100_000n);
  });

  it("applies the larger of capstone vs à-la-carte discount, never both", () => {
    const ent = learnerEntitlementsSchema.parse({
      alaCarteDiscountBps: 1000,
      capstoneDiscountBps: 2000,
    });
    const t = computeCartTotals({
      lines: [capstone("p", 500_000n), course("c", 100_000n)],
      entitlements: ent,
      gstRateBps: GST,
    });
    // capstone gets 20%, course gets 10%
    expect(t.lines[0].entitlementDiscountMinor).toBe(100_000n);
    expect(t.lines[1].entitlementDiscountMinor).toBe(10_000n);
    expect(t.totalMinor).toBe(t.subtotalMinor - t.discountMinor);
  });

  it("distributes a percent coupon proportionally with exact total", () => {
    const t = computeCartTotals({
      lines: [course("a", 100000n), course("b", 300000n)],
      coupon: { discountType: "PERCENT", percentBps: 1000 },
      gstRateBps: GST,
    });
    const couponTotal = t.lines.reduce((s, l) => s + l.couponDiscountMinor, 0n);
    expect(couponTotal).toBe(40000n); // 10% of 4000.00
    expect(t.totalMinor).toBe(360000n);
  });

  it("caps a fixed coupon at the eligible base and respects itemTypes", () => {
    const t = computeCartTotals({
      lines: [course("a", 50000n), capstone("p", 500_000n)],
      coupon: {
        discountType: "FIXED_AMOUNT",
        amountMinor: 100000n,
        itemTypes: ["COURSE"],
      },
      gstRateBps: GST,
    });
    // Only the ₹500 course is eligible; coupon capped at 50000.
    expect(t.lines[0].couponDiscountMinor).toBe(50000n);
    expect(t.lines[1].couponDiscountMinor).toBe(0n);
  });

  it("ignores coupons under their minimum subtotal", () => {
    const t = computeCartTotals({
      lines: [course("a", 50000n)],
      coupon: {
        discountType: "PERCENT",
        percentBps: 5000,
        minSubtotalMinor: 100000n,
      },
      gstRateBps: GST,
    });
    expect(t.discountMinor).toBe(0n);
  });

  it("keeps line-level tax + taxable equal to net (no paisa lost)", () => {
    const t = computeCartTotals({
      lines: [course("a", 123457n), capstone("p", 999_999n)],
      coupon: { discountType: "PERCENT", percentBps: 1234 },
      entitlements: learnerEntitlementsSchema.parse({ alaCarteDiscountBps: 500 }),
      gstRateBps: GST,
    });
    for (const line of t.lines) {
      expect(line.taxableMinor + line.taxMinor).toBe(line.netMinor);
    }
    expect(t.totalMinor).toBe(t.lines.reduce((s, l) => s + l.netMinor, 0n));
  });
});

describe("coupon seller scope", () => {
  const fromA = { ...course("a", 100_000n), sellerOrganizationId: "tenant-a" };
  const fromB = { ...course("b", 100_000n), sellerOrganizationId: "tenant-b" };
  const platform = { ...course("p", 100_000n), sellerOrganizationId: null };
  const half = { discountType: "PERCENT" as const, percentBps: 5000 };

  it("a tenant coupon discounts only that tenant's lines", () => {
    const t = computeCartTotals({
      lines: [fromA, fromB, platform],
      coupon: { ...half, sellerOrganizationIds: ["tenant-a"] },
      gstRateBps: GST,
    });
    const discount = Object.fromEntries(t.lines.map((l) => [l.cartItemId, l.couponDiscountMinor]));
    // The discount comes out of the seller's earnings, so it must never land
    // on another seller's line or on a platform SKU.
    expect(discount).toEqual({ a: 50_000n, b: 0n, p: 0n });
    expect(t.discountMinor).toBe(50_000n);
  });

  it("a fixed-amount tenant coupon is capped by that tenant's lines alone", () => {
    const t = computeCartTotals({
      lines: [{ ...course("a", 30_000n), sellerOrganizationId: "tenant-a" }, fromB],
      coupon: {
        discountType: "FIXED_AMOUNT",
        amountMinor: 80_000n,
        sellerOrganizationIds: ["tenant-a"],
      },
      gstRateBps: GST,
    });
    expect(t.discountMinor).toBe(30_000n);
    expect(t.lines.find((l) => l.cartItemId === "b")!.couponDiscountMinor).toBe(0n);
  });

  it("a platform coupon (no seller scope) still applies to every line", () => {
    const t = computeCartTotals({
      lines: [fromA, fromB, platform],
      coupon: half,
      gstRateBps: GST,
    });
    expect(t.discountMinor).toBe(150_000n);
  });
});
