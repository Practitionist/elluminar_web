import { formatMoney } from "@/lib/money";

type Totals = {
  subtotalMinor: bigint;
  discountMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  coupon: { code: string } | null;
  appliedEntitlement: boolean;
  lines: Array<{ couponDiscountMinor: bigint }>;
};

/** What the cart's order summary shows, ready to print: the page and the coupon preview share it. */
export function cartSummary(pricing: Totals) {
  const couponMinor = pricing.lines.reduce((sum, l) => sum + l.couponDiscountMinor, 0n);
  const otherMinor = pricing.discountMinor - couponMinor;
  const shown = (minor: bigint) => (minor > 0n ? formatMoney(minor) : null);
  return {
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
    free: pricing.totalMinor === 0n,
  };
}

export type CartSummary = ReturnType<typeof cartSummary>;
