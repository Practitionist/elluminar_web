import { formatMoney } from "@/lib/money";

/**
 * Said for a code that does not exist, is switched off, has not started, or belongs to something that
 * isn't in the cart. One sentence for all of them, so nobody can find out which codes exist.
 */
export const COUPON_NOT_FOR_THIS_CART = "That code doesn't work for what's in your cart.";

/**
 * Why a coupon gives nothing for this cart, in words for the student, or null when it applies. The
 * specific reasons are given only for a coupon that covers something in the cart.
 */
export function couponProblem(
  coupon: {
    startsAt: Date | null;
    endsAt: Date | null;
    minSubtotalMinor: bigint | null;
    maxRedemptions: number | null;
    maxPerUser: number;
  },
  use: {
    /** What the items it covers cost before the coupon. */
    baseMinor: bigint;
    discountMinor: bigint;
    usedByAll: number;
    usedByUser: number;
  },
  now: Date,
): string | null {
  if (use.baseMinor <= 0n || (coupon.startsAt && coupon.startsAt > now)) {
    return COUPON_NOT_FOR_THIS_CART;
  }
  if (coupon.endsAt && coupon.endsAt < now) return "That coupon has expired.";
  if (use.usedByUser >= coupon.maxPerUser) return "You've already used that coupon.";
  if (coupon.maxRedemptions != null && use.usedByAll >= coupon.maxRedemptions) {
    return "That coupon has reached its limit.";
  }
  if (coupon.minSubtotalMinor != null && use.baseMinor < coupon.minSubtotalMinor) {
    return `That coupon needs at least ${formatMoney(coupon.minSubtotalMinor)} of the items it covers.`;
  }
  // Too small to take off a whole paisa.
  return use.discountMinor > 0n ? null : COUPON_NOT_FOR_THIS_CART;
}
