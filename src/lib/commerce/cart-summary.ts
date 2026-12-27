import { formatMoney } from "@/lib/money";

type Totals = {
  subtotalMinor: bigint;
  discountMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  coupon: { code: string } | null;
  appliedEntitlement: boolean;
  lines: Array<{
    cartItemId: string;
    unitAmountMinor: bigint;
    entitlementDiscountMinor: bigint;
    couponDiscountMinor: bigint;
  }>;
};

/**
 * Which items were priced, and at what before any coupon. Two summaries with different fingerprints
 * are of different carts, so one must not be shown beside the other's items.
 */
export function cartFingerprint(lines: Totals["lines"]): string {
  return lines
    .map((l) => `${l.cartItemId}:${l.unitAmountMinor - l.entitlementDiscountMinor}`)
    .sort()
    .join();
}

/**
 * What the cart's order summary shows, ready to print: the page and the coupon preview share it.
 * `lowest` is the lowest price of the last 30 days of each discounted item (`lowestPricesOfDiscounted`).
 */
export function cartSummary(pricing: Totals, lowest: Array<{ title: string; amount: string }>) {
  const couponMinor = pricing.lines.reduce((sum, l) => sum + l.couponDiscountMinor, 0n);
  const otherMinor = pricing.discountMinor - couponMinor;
  const shown = (minor: bigint) => (minor > 0n ? formatMoney(minor) : null);
  return {
    fingerprint: cartFingerprint(pricing.lines),
    subtotal: formatMoney(pricing.subtotalMinor),
    /** Taken off without a coupon, for example by a membership. */
    discount: shown(otherMinor),
    member: pricing.appliedEntitlement,
    coupon: pricing.coupon
      ? {
          code: pricing.coupon.code,
          discount: formatMoney(couponMinor),
          totalBefore: formatMoney(pricing.totalMinor + couponMinor),
        }
      : null,
    tax: shown(pricing.taxMinor),
    total: formatMoney(pricing.totalMinor),
    lowest,
    free: pricing.totalMinor === 0n,
  };
}

export type CartSummary = ReturnType<typeof cartSummary>;
