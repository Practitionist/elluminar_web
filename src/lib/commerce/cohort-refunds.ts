import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { lockPayment, refundHold } from "@/lib/commerce/dispute-hold";
import { db } from "@/lib/db";
import { OWED_REFUND_WHERE } from "@/lib/learning/project-runs";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { isUniqueViolationOn } from "@/lib/prisma-error";

/** Requests of one run. The sweep makes the rest. */
const BATCH = 100;

/**
 * Seats that were paid for in a cancelled cohort, and for which nobody has asked the money back. A request that staff
 * refused is not made again, and a buyer's own request, or one that failed and is still owed, stands for ours.
 */
const owedSeatWhere = (cohortId?: string) =>
  ({
    cohortId,
    cohort: { status: "CANCELLED", cancelledAt: { not: null } },
    fulfillmentStatus: "FULFILLED",
    totalMinor: { gt: 0n },
    order: { payments: { some: { status: "CAPTURED" } } },
    refunds: {
      none: {
        OR: [
          { reason: "COHORT_CANCELLED" },
          { status: { in: ["REQUESTED", "APPROVED", "PROCESSING", "PROCESSED"] } },
          OWED_REFUND_WHERE,
        ],
      },
    },
  }) satisfies Prisma.OrderItemWhereInput;

/**
 * Asks for the money of every buyer of a cancelled cohort, as if they had asked themselves: staff approve each request on
 * the Refunds page, and only then `executeRefund` sends it. Safe to repeat and to run twice at once: one request per seat.
 * The cancelling calls it, and the sweep repeats it for all cancelled cohorts, which also finds a seat whose payment was in
 * dispute with the bank until now.
 */
export async function requestCohortRefunds(cohortId?: string): Promise<{ refundsRequested: number }> {
  const failures = createRunReporter("cohort-refunds");
  // A seat in dispute stays on the list, so it must not take the place of the others.
  const seats = await db.orderItem.findMany({
    where: owedSeatWhere(cohortId),
    orderBy: { id: "asc" },
    select: { id: true },
  });
  let refundsRequested = 0;
  for (const { id } of seats) {
    if (refundsRequested >= BATCH) break;
    try {
      if (await requestOne(id)) refundsRequested += 1;
    } catch (err) {
      if (!isUniqueViolationOn(err, "orderItemId")) failures.add("not-requested", err, { orderItemId: id });
    }
  }
  failures.flush();
  return { refundsRequested };
}

async function requestOne(orderItemId: string): Promise<boolean> {
  const payment = await db.payment.findFirst({
    where: { status: "CAPTURED", order: { items: { some: { id: orderItemId } } } },
    select: { id: true },
  });
  if (!payment) return false;
  return db.$transaction(async (tx) => {
    // First, as `requestRefund` does, so a dispute or a request that comes now is seen or sees this one.
    await lockPayment(tx, payment);
    if (await refundHold(tx, payment.id)) return false;
    const seat = await tx.orderItem.findFirst({
      where: { id: orderItemId, ...owedSeatWhere() },
      select: {
        totalMinor: true,
        order: { select: { currency: true } },
        cohort: { select: { cancelReason: true } },
      },
    });
    if (!seat) return false;
    await tx.refund.create({
      data: {
        paymentId: payment.id,
        orderItemId,
        kind: "ITEM",
        amountMinor: seat.totalMinor,
        currency: seat.order.currency,
        reason: "COHORT_CANCELLED",
        note: `The cohort was cancelled: ${seat.cohort!.cancelReason}`,
        status: "REQUESTED",
      },
    });
    return true;
  });
}
