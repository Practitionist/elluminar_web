"use server";

import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { RefundReason } from "@/generated/prisma/enums";
import { courseRefundBlocker, loadCourseRefundState } from "@/lib/commerce/course-refund";
import { lockPayment, refundHold } from "@/lib/commerce/dispute-hold";
import { executeRefund } from "@/lib/commerce/refunds";
import { db } from "@/lib/db";
import {
  lockRun,
  MENTOR_VACANCY_REFUND_DAYS,
  projectRefundOption,
  runStateSelect,
} from "@/lib/learning/project-runs";
import { getPaymentProvider } from "@/lib/payments";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { ActionError, adminActionClient, authActionClient, rateLimit } from "@/lib/safe-action";

const PROJECT_NOT_REFUNDABLE = `Projects are refundable until your kickoff time, or once you've had no mentor for ${MENTOR_VACANCY_REFUND_DAYS} days.`;

/** Not a payment that fulfilment held back whole (`holdForRefund`), which names no order item. */
const REFUND_OF_APPLIED_PAYMENT = { orderItemId: { not: null } };

/** Staff read this on the request, before anything the learner wrote. */
const NO_MENTOR_NOTE = `No mentor for ${MENTOR_VACANCY_REFUND_DAYS} days or more.`;

/**
 * 14-day guarded refunds (user decision):
 * - Courses/cohort seats: within OrderItem.refundableUntil, void once >30% of
 *   content is consumed or the course is completed. Cohort seats additionally
 *   only until the cohort starts (`courseRefundBlocker`).
 * - Projects: until the kickoff time passes, and after it once the run has gone 7 days without a
 *   mentor (`projectRefundOption`).
 * Approval checks both again, as of the moment the learner asked.
 */
export const requestRefund = authActionClient
  .use(rateLimit("refund-request"))
  .inputSchema(
    z.object({
      orderItemId: z.uuid(),
      note: z.string().max(1000).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const item = await db.orderItem.findUnique({
      where: { id: parsedInput.orderItemId },
      include: {
        order: true,
        projectInstances: true,
        refunds: true,
      },
    });
    if (!item || item.order.userId !== ctx.session.user.id) {
      throw new ActionError("Order item not found.");
    }
    if (item.order.status !== "PAID" && item.order.status !== "PARTIALLY_REFUNDED") {
      throw new ActionError("This order isn't refundable.");
    }
    if (item.fulfillmentStatus === "REFUNDED") {
      throw new ActionError("Already refunded.");
    }
    // A line discounted to zero has nothing to give back (and a zero refund
    // would break `refunds_amount_positive`).
    if (item.totalMinor <= 0n) {
      throw new ActionError("Nothing was paid for this item, so there is nothing to refund.");
    }
    if (item.refunds.some((r) => ["REQUESTED", "APPROVED", "PROCESSING"].includes(r.status))) {
      throw new ActionError("A refund request is already open for this item.");
    }

    const payment = await db.payment.findFirst({
      where: { orderId: item.orderId, status: "CAPTURED" },
    });
    if (!payment) throw new ActionError("No captured payment found for this order.");

    // Two tabs can both pass the "already open" check above; the partial unique
    // index on live refunds per order item is what actually stops the second.
    const refund = await db
      .$transaction(async (tx) => {
        // First, so a dispute that arrives now either is seen here or sees this request.
        await lockPayment(tx, { id: payment.id });
        if (await refundHold(tx, payment.id)) {
          throw new ActionError(
            "Your bank has a dispute open on this payment, so it can't be refunded until the bank decides.",
          );
        }
        const reversed = await tx.orderItem.count({
          where: { id: item.id, fulfillmentStatus: "REFUNDED" },
        });
        if (reversed > 0) throw new ActionError("Already refunded.");
        const askedAt = new Date();
        let reason: RefundReason = "WITHIN_WINDOW";
        let note = parsedInput.note;
        const run = item.projectInstances[0];
        if (item.itemType === "PROJECT") {
          // Under the run's lock, so a mentor assigned at the same moment sees this request or is
          // seen by it.
          if (run) await lockRun(tx, run.id);
          const state = run
            ? await tx.projectInstance.findUniqueOrThrow({
                where: { id: run.id },
                select: runStateSelect,
              })
            : null;
          const option = state ? projectRefundOption(state, askedAt) : null;
          if (!option) throw new ActionError(PROJECT_NOT_REFUNDABLE);
          if (option === "PRE_KICKOFF") {
            reason = "PRE_KICKOFF";
          } else {
            reason = "OTHER";
            note = [NO_MENTOR_NOTE, note].filter(Boolean).join(" ");
          }
        } else {
          const blocked = courseRefundBlocker(await loadCourseRefundState(tx, item.id), askedAt);
          if (blocked) throw new ActionError(blocked);
        }
        return tx.refund.create({
          data: {
            paymentId: payment.id,
            orderItemId: item.id,
            kind: "ITEM",
            amountMinor: item.totalMinor,
            currency: item.order.currency,
            reason,
            note,
            status: "REQUESTED",
            requestedById: ctx.session.user.id,
            // Approval judges the request as of this moment.
            createdAt: askedAt,
          },
        });
      })
      .catch((err) => {
        if (isUniqueViolationOn(err, "orderItemId")) {
          throw new ActionError("A refund request is already open for this item.");
        }
        throw err;
      });
    Sentry.logger.info("refund requested", {
      refundId: refund.id,
      orderItemId: item.id,
      orderId: item.orderId,
    });

    revalidatePath("/learn/orders");
    if (item.projectInstances[0]) {
      revalidatePath(`/learn/projects/${item.projectInstances[0].id}`);
    }
    return { ok: true };
  });

/**
 * Admin decision. Approval is a compare-and-swap REQUESTED → PROCESSING, so two
 * admins (or a double click) cannot both reach the provider; the refund itself
 * and its reversals run in `executeRefund`, which is idempotent.
 */
export const decideRefund = adminActionClient
  .inputSchema(
    z.object({
      refundId: z.uuid(),
      decision: z.enum(["APPROVED", "REJECTED"]),
      note: z.string().max(1000).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const decided = { decidedById: ctx.session.user.id, decidedAt: new Date() };

    if (parsedInput.decision === "REJECTED") {
      const rejected = await db.refund.updateMany({
        // A payment held by fulfilment bought nothing, so rejecting it would keep money for nothing.
        where: {
          id: parsedInput.refundId,
          status: "REQUESTED",
          ...REFUND_OF_APPLIED_PAYMENT,
        },
        data: { status: "REJECTED", ...decided, note: parsedInput.note },
      });
      if (rejected.count !== 1) {
        const held = await db.refund.count({
          where: { id: parsedInput.refundId, status: "REQUESTED" },
        });
        throw new ActionError(
          held > 0
            ? "This payment gave the buyer nothing, so it can only be refunded."
            : "Refund not found or already decided.",
        );
      }
      Sentry.logger.info("refund decided", { refundId: parsedInput.refundId, status: "REJECTED" });
      revalidatePath("/admin/refunds");
      return { ok: true, status: "rejected" as const };
    }

    // Eligibility is re-checked in the transaction that claims the refund: a
    // project may have been finalised since the learner asked.
    // The instance row lock orders this against `finalizeProjectInstance`, which
    // refuses while a refund is open.
    const claimed = await db.$transaction(async (tx) => {
      const refund = await tx.refund.findFirst({
        where: { id: parsedInput.refundId, status: "REQUESTED" },
        select: {
          createdAt: true,
          paymentId: true,
          orderItem: { select: { id: true, itemType: true } },
          payment: { select: { provider: true, mode: true } },
        },
      });
      if (!refund) return "not-found" as const;
      // Approving here would strand it: these keys cannot refund the other account's payment.
      if (
        refund.payment.provider === "RAZORPAY" &&
        refund.payment.mode !== getPaymentProvider().mode()
      ) {
        return "wrong-mode" as const;
      }
      await lockPayment(tx, { id: refund.paymentId });
      if (await refundHold(tx, refund.paymentId)) return "disputed" as const;
      if (refund.orderItem?.itemType === "PROJECT") {
        const run = await tx.projectInstance.findFirst({
          where: { orderItemId: refund.orderItem.id },
          select: { id: true },
        });
        if (!run) return "ineligible" as const;
        await lockRun(tx, run.id);
        const state = await tx.projectInstance.findUniqueOrThrow({
          where: { id: run.id },
          select: runStateSelect,
        });
        // As of the request: a learner who asked in time does not lose the refund while staff decide.
        if (!projectRefundOption(state, refund.createdAt)) return "ineligible" as const;
      } else if (refund.orderItem) {
        const state = await loadCourseRefundState(tx, refund.orderItem.id);
        const blocked = courseRefundBlocker(state, refund.createdAt);
        if (blocked) return { courseBlocked: blocked };
      }
      const moved = await tx.refund.updateMany({
        where: { id: parsedInput.refundId, status: "REQUESTED" },
        data: { status: "PROCESSING", ...decided },
      });
      return moved.count === 1 ? ("claimed" as const) : ("not-found" as const);
    });
    if (claimed === "not-found") throw new ActionError("Refund not found or already decided.");
    if (claimed === "wrong-mode") {
      throw new ActionError(
        "This payment was taken with the other Razorpay account (test or live), so it can't be refunded here.",
      );
    }
    if (claimed === "disputed") {
      throw new ActionError(
        "The customer's bank has disputed this payment, so refunding it could pay them twice. Wait for the bank's decision; the Disputes page shows it.",
      );
    }
    if (typeof claimed === "object") {
      throw new ActionError(
        `This refund didn't qualify when the student asked: ${claimed.courseBlocked} Reject the request instead.`,
      );
    }
    if (claimed === "ineligible") {
      throw new ActionError(
        "This project was already kicked off or finalised, so it can't be refunded; reject the request instead.",
      );
    }

    const result = await executeRefund(parsedInput.refundId);
    revalidatePath("/admin/refunds");

    if (result.status === "failed") {
      throw new ActionError(`The payment provider declined the refund: ${result.reason}`);
    }
    // "pending": the provider did not answer. The refund stays in PROCESSING and
    // the sweeper finishes it; retrying by hand cannot double-refund.
    return {
      ok: true,
      status: result.status === "pending" ? ("pending" as const) : ("processed" as const),
    };
  });
