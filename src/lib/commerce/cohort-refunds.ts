import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { lockPayment, refundHold } from "@/lib/commerce/dispute-hold";
import { LEFT_TO_BUYER } from "@/lib/commerce/refund-terms";
import { db } from "@/lib/db";
import { eventNoticeKey, queueEventEmail } from "@/lib/event-emails";
import { OWED_REFUND_WHERE } from "@/lib/learning/project-runs";
import { notify } from "@/lib/notices";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { isUniqueViolationOn } from "@/lib/prisma-error";

/** Requests of one run. The sweep makes the rest. */
const BATCH = 100;

/**
 * Seats that were paid for in a cancelled cohort, and for which nobody has asked the money back. A request that staff
 * refused is not made again, and a buyer's own request, or one that failed and is still owed, stands for ours. Not of a
 * buyer who completed the course: a refund would end their certificate, so only they ask for it.
 */
const owedSeatWhere = (cohortId?: string) =>
  ({
    cohortId,
    cohort: { status: "CANCELLED", cancelledAt: { not: null } },
    fulfillmentStatus: "FULFILLED",
    totalMinor: { gt: 0n },
    order: { payments: { some: { status: "CAPTURED" } } },
    enrollmentGrants: { none: { enrollment: { completedAt: { not: null } } } },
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
 * Asks for the money of every buyer of a cancelled cohort who has not completed the course, as if they had asked themselves: staff approve each request on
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

/**
 * Closes our own request instead of sending it when its buyer has completed the course since, and tells them that they can
 * choose. Of one that failed and is tried again, the row stays FAILED and a closed one beside it says so. The caller is about
 * to send the refund, knows that the provider has none for it, and holds the payment's lock. Returns whether it was closed.
 */
export async function leaveToFinished(tx: Prisma.TransactionClient, refundId: string, now: Date): Promise<boolean> {
  const refund = await tx.refund.findFirst({
    where: {
      id: refundId,
      reason: "COHORT_CANCELLED",
      requestedById: null,
      OR: [{ status: { in: ["REQUESTED", "PROCESSING"] } }, OWED_REFUND_WHERE],
      orderItem: { is: { enrollmentGrants: { some: { enrollment: { completedAt: { not: null } } } } } },
    },
    include: { orderItem: { select: { title: true, order: { select: { userId: true } } } } },
  });
  if (!refund) return false;
  const closed = { status: "REJECTED", decidedById: null, decidedAt: now, refusalReason: LEFT_TO_BUYER } as const;
  const failed = refund.status === "FAILED";
  const { count } = await tx.refund.updateMany({
    where: { id: refund.id, status: refund.status, failureClosedAt: null },
    data: failed ? { failureClosedAt: now } : closed,
  });
  if (count !== 1) return false;
  const { paymentId, orderItemId, kind, amountMinor, currency, reason, note, createdAt } = refund;
  const { id } = failed
    ? await tx.refund.create({
        data: { paymentId, orderItemId, kind, amountMinor, currency, reason, note, createdAt, ...closed },
        select: { id: true },
      })
    : refund;
  await notify(tx, {
    userId: refund.orderItem!.order.userId,
    kind: "payment",
    category: "REFUND",
    title: "Your refund is your choice",
    body: `“${refund.orderItem!.title}”: ${LEFT_TO_BUYER}`,
    actionUrl: "/learn/orders",
    dedupeKey: eventNoticeKey("refund-refused", id),
  });
  await queueEventEmail(tx, "refund-refused", id);
  return true;
}
