import "server-only";

import * as Sentry from "@sentry/nextjs";

import type { Prisma } from "@/generated/prisma/client";
import type { RefundReason } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import { courseRefundTerms, loadCourseRefundState } from "@/lib/commerce/course-refund";
import { lockPayment, refundHold } from "@/lib/commerce/dispute-hold";
import {
  projectRefund,
  refundInWords,
  refundMinor,
  refundStateSelect,
  type ProjectRefund,
} from "@/lib/commerce/project-refund";
import { db } from "@/lib/db";
import { hasOpenRefund, lockRun, MENTOR_VACANCY_REFUND_DAYS, OWED_REFUND_WHERE } from "@/lib/learning/project-runs";
import { formatMoney } from "@/lib/money";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { ActionError } from "@/lib/safe-action";

type Tx = Prisma.TransactionClient;

/** Who asks, and in what words. A buyer has the refund rules; staff do not, and never act on an order of their own. */
export type RefundAsked = { orderItemId: string } & (
  | { buyerId: string; note?: string; /** What the page showed, in paise. */ expectedMinor?: bigint }
  | { staffId: string; /** The buyer reads it. */ reason: string }
);

/** Staff read this on the request, before anything the learner wrote. */
const NO_MENTOR_NOTE = `No mentor for ${MENTOR_VACANCY_REFUND_DAYS} days or more.`;

/** Likewise, for a seat whose window is longer than it was sold with. */
const MOVED_NOTE = "The cohort was moved after this seat was ordered.";

/** Likewise, for a buyer who had finished the course of a cancelled cohort and chose the money. */
const FINISHED_NOTE = "The student finished the course and chose the refund. It ends their certificate.";

/** The reason kept on a project's refund. Losing the mentor has no value of its own: the note says it. */
const PROJECT_REFUND_REASON: Record<Exclude<ProjectRefund, { share: "NONE" }>["why"], RefundReason> = {
  NOT_STARTED: "PRE_KICKOFF",
  MENTOR_MISSED_KICKOFF: "MENTOR_MISSED_KICKOFF",
  NO_MENTOR: "OTHER",
  NOT_REVIEWED: "STARTED_NOT_REVIEWED",
};

type Terms = { reason: RefundReason; amountMinor: bigint; note: string | undefined };
type Item = Prisma.OrderItemGetPayload<{ include: { order: true; projectRun: true } }>;

const ALREADY_OPEN = "A refund request is already open for this item.";

/** What the refund rules give a buyer who asks now, or an error that says why nothing. */
async function termsForBuyer(tx: Tx, item: Item, note: string | undefined, askedAt: Date): Promise<Terms> {
  if (item.productType === "PROJECT") {
    // One that failed is still owed for the amount and moment it was asked for: staff send it again.
    if (await hasOpenRefund(tx, item.id)) throw new ActionError(ALREADY_OPEN);
    const run = item.projectRun;
    if (!run) throw new ActionError("This project can't be refunded here. Contact support.");
    const state = await tx.projectRun.findUniqueOrThrow({ where: { id: run.id }, select: refundStateSelect });
    const refund = projectRefund(state, askedAt);
    if (refund.share === "NONE") throw new ActionError(refundInWords(refund, state, item, askedAt));
    return {
      reason: PROJECT_REFUND_REASON[refund.why],
      amountMinor: refundMinor(refund, item.totalMinor),
      note: refund.why === "NO_MENTOR" ? [NO_MENTOR_NOTE, note].filter(Boolean).join(" ") : note,
    };
  }
  const terms = courseRefundTerms(await loadCourseRefundState(tx, item.id), askedAt);
  if (terms.blocked) throw new ActionError(terms.blocked);
  // This request takes the place of one that failed.
  await tx.refund.updateMany({
    where: { orderItemId: item.id, ...OWED_REFUND_WHERE },
    data: { failureClosedAt: askedAt },
  });
  const forStaff =
    terms.why === "COHORT_MOVED" ? MOVED_NOTE : terms.finished?.certificateEnds ? FINISHED_NOTE : undefined;
  return {
    reason:
      terms.why === "COHORT_CANCELLED" ? "COHORT_CANCELLED" : terms.why === "COHORT_MOVED" ? "OTHER" : "WITHIN_WINDOW",
    amountMinor: item.totalMinor,
    note: [forStaff, note].filter(Boolean).join(" ") || undefined,
  };
}

/** Always everything that was paid for the item, whatever its rules say. */
async function termsForStaff(tx: Tx, item: Item, reason: string): Promise<Terms> {
  if (await hasOpenRefund(tx, item.id)) {
    throw new ActionError("A refund of this is open already, or did not go out. Settle that one on the Refunds page.");
  }
  if (item.projectRun) {
    const appeal = { status: "OPEN", projectReview: { projectRunId: item.projectRun.id } } as const;
    if ((await tx.verdictAppeal.count({ where: appeal })) > 0) {
      throw new ActionError("The student has appealed the final marking of this project. Decide that first.");
    }
  }
  return { reason: "GOODWILL", amountMinor: item.totalMinor, note: reason };
}

/**
 * Asks for the refund of one order item: the only way a request of a person is made, whether the buyer asks or staff start
 * it for them. It waits for a decision on the Refunds page, and only then `executeRefund` sends it.
 */
export async function askForRefund(asked: RefundAsked): Promise<{ projectRunId: string | null }> {
  const byStaff = "staffId" in asked;
  const item = await db.orderItem.findFirst({
    where: {
      id: asked.orderItemId,
      order: { userId: byStaff ? { not: asked.staffId } : asked.buyerId },
    },
    include: { order: true, projectRun: true, refunds: true },
  });
  if (!item) {
    throw new ActionError(byStaff ? "There is no such item, or it is your own order." : "Order item not found.");
  }
  // Before the order's status, which says less: an order that was refunded as a whole is no longer PAID.
  if (item.fulfillmentStatus === "REFUNDED") throw new ActionError("Already refunded.");
  if (item.order.status !== "PAID" && item.order.status !== "PARTIALLY_REFUNDED") {
    throw new ActionError("This order isn't refundable.");
  }
  // A line discounted to zero has nothing to give back (and a zero refund
  // would break `refunds_amount_positive`).
  if (item.totalMinor <= 0n) {
    throw new ActionError("Nothing was paid for this item, so there is nothing to refund.");
  }
  if (item.refunds.some((r) => ["REQUESTED", "APPROVED", "PROCESSING"].includes(r.status))) {
    throw new ActionError(ALREADY_OPEN);
  }
  const payment = await db.payment.findFirst({ where: { orderId: item.orderId, status: "CAPTURED" } });
  if (!payment) throw new ActionError("No captured payment found for this order.");

  // Two tabs can both pass the "already open" check above; the partial unique
  // index on live refunds per order item is what actually stops the second.
  const refund = await db
    .$transaction(async (tx) => {
      // First, so a dispute that arrives now either is seen here or sees this request.
      await lockPayment(tx, { id: payment.id });
      if (await refundHold(tx, payment.id)) {
        throw new ActionError(
          byStaff
            ? "The buyer's bank has a dispute open on this payment, so it can't be refunded until the bank decides."
            : "Your bank has a dispute open on this payment, so it can't be refunded until the bank decides.",
        );
      }
      const reversed = await tx.orderItem.count({ where: { id: item.id, fulfillmentStatus: "REFUNDED" } });
      if (reversed > 0) throw new ActionError("Already refunded.");
      // Under the run's lock, so a mentor assigned, a review given or a kickoff reported at the same
      // moment sees this request or is seen by it.
      if (item.projectRun) await lockRun(tx, item.projectRun.id);
      const askedAt = new Date();
      const { reason, amountMinor, note } = byStaff
        ? await termsForStaff(tx, item, asked.reason)
        : await termsForBuyer(tx, item, asked.note, askedAt);
      if (!byStaff && asked.expectedMinor !== undefined && asked.expectedMinor !== amountMinor) {
        throw new ActionError(
          `What you would get back has changed to ${formatMoney(amountMinor, item.order.currency)}. Nothing was requested. Reload the page and read it again.`,
        );
      }
      const request = await tx.refund.create({
        data: {
          paymentId: payment.id,
          orderItemId: item.id,
          kind: amountMinor < item.totalMinor ? "PARTIAL" : "ITEM",
          amountMinor,
          currency: item.order.currency,
          reason,
          note,
          status: "REQUESTED",
          requestedById: byStaff ? asked.staffId : asked.buyerId,
          // Approval judges the request as of this moment.
          createdAt: askedAt,
        },
      });
      if (byStaff) {
        await writeAudit(tx, {
          actorId: asked.staffId,
          actorKind: "ADMIN",
          action: "refund.started_by_staff",
          entityType: "Refund",
          entityId: request.id,
          changes: [
            { field: "orderItemId", after: item.id },
            { field: "amountMinor", after: amountMinor.toString() },
          ],
        });
      }
      await notifyStaff(tx, {
        category: "REFUND",
        title: "A refund request waits for you",
        body: `“${item.title}”, order #${item.order.orderNo}. Work on a project stops until you decide.`,
        actionUrl: "/admin/refunds",
      });
      return request;
    })
    .catch((err) => {
      if (isUniqueViolationOn(err, "orderItemId")) throw new ActionError(ALREADY_OPEN);
      throw err;
    });
  Sentry.logger.info("refund requested", {
    refundId: refund.id,
    orderItemId: item.id,
    orderId: item.orderId,
    byStaff,
  });
  return { projectRunId: item.projectRun?.id ?? null };
}

/** What the staff pages read of an order item to know whether a refund can be started. */
export const staffRefundSelect = {
  id: true,
  title: true,
  productType: true,
  totalMinor: true,
  fulfillmentStatus: true,
  refunds: { select: { status: true, failureClosedAt: true } },
} satisfies Prisma.OrderItemSelect;

/** Whether the button is shown. `askForRefund` checks everything again. */
export const canStartRefund = (item: Prisma.OrderItemGetPayload<{ select: typeof staffRefundSelect }>) =>
  item.totalMinor > 0n &&
  item.fulfillmentStatus === "FULFILLED" &&
  item.refunds.every((r) => r.status === "REJECTED" || (r.status === "FAILED" && r.failureClosedAt !== null));
