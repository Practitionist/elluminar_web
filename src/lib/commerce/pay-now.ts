import type { OrderStatus, PaymentStatus, ProviderMode } from "@/generated/prisma/enums";

/** An unpaid order with less time than this left is not handed back to the buyer, when it holds a seat or a coupon. */
export const REUSE_MIN_LEFT_MS = 5 * 60_000;

export const ORDER_OUT_OF_DATE =
  "This order can't be paid any more: a price, a coupon or what's on sale has changed. Add it to your cart again.";

/**
 * Why an unpaid order can't be paid now, in words for its buyer, or null. Null does not promise it: checkout still
 * checks prices and what the buyer has, on the click.
 */
export function unpaidOrderBlocker(
  order: {
    status: OrderStatus;
    expiresAt: Date | null;
    couponId: string | null;
    items: { cohortId: string | null; product: { status: string } }[];
    payments: { status: PaymentStatus; mode: ProviderMode | null }[];
  },
  mode: ProviderMode | null,
  now = new Date(),
): string | null {
  const again = "Add it to your cart again.";
  const holds = order.couponId !== null || order.items.some((i) => i.cohortId !== null);
  const left = (order.expiresAt?.getTime() ?? 0) - now.getTime();
  if (order.status === "EXPIRED" || left <= (holds ? REUSE_MIN_LEFT_MS : 0)) {
    return `The time to pay this order ran out. ${again}`;
  }
  if (order.status !== "PENDING_PAYMENT") return ORDER_OUT_OF_DATE;
  if (order.items.some((i) => i.product.status !== "PUBLISHED")) {
    return "Something in this order is no longer on sale.";
  }
  if (!mode) return "We can't take payments at the moment. Please try again later.";
  if (order.payments.some((p) => p.status === "CREATED" && p.mode === mode)) return null;
  return `This order can't be paid any more. ${again}`;
}
