"use server";

import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { RefundReason } from "@/generated/prisma/enums";
import { courseRefundBlocker, courseRefundTerms, loadCourseRefundState } from "@/lib/commerce/course-refund";
import { lockPayment, refundHold } from "@/lib/commerce/dispute-hold";
import {
  projectRefund,
  refundInWords,
  refundMinor,
  refundStateSelect,
  type ProjectRefund,
} from "@/lib/commerce/project-refund";
import {
  closeFailedRefund,
  executeRefund,
  retryFailedRefund,
  settleByProviderRefund,
} from "@/lib/commerce/refunds";
import { db } from "@/lib/db";
import { eventNoticeKey, queueEventEmail } from "@/lib/event-emails";
import { resumeAfterRefund } from "@/lib/learning/due-dates";
import {
  hasOpenRefund,
  lockRun,
  MENTOR_VACANCY_REFUND_DAYS,
  OWED_REFUND_WHERE,
} from "@/lib/learning/project-runs";
import { formatMoney } from "@/lib/money";
import { notify } from "@/lib/notices";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { getPaymentProvider } from "@/lib/payments";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { ActionError, adminActionClient, authActionClient, rateLimit } from "@/lib/safe-action";
import { refundRefusalSchema } from "@/lib/validation/refund";

/** Not a payment that fulfilment held back whole (`holdForRefund`), which names no order item. */
const REFUND_OF_APPLIED_PAYMENT = { orderItemId: { not: null } };

/** Staff read this on the request, before anything the learner wrote. */
const NO_MENTOR_NOTE = `No mentor for ${MENTOR_VACANCY_REFUND_DAYS} days or more.`;

/** Likewise, for a seat whose window is longer than it was sold with. */
const MOVED_NOTE = "The cohort was moved after this seat was ordered.";

/** The reason kept on a project's refund. Losing the mentor has no value of its own: the note says it. */
const PROJECT_REFUND_REASON: Record<Exclude<ProjectRefund, { share: "NONE" }>["why"], RefundReason> = {
  NOT_STARTED: "PRE_KICKOFF",
  MENTOR_MISSED_KICKOFF: "MENTOR_MISSED_KICKOFF",
  NO_MENTOR: "OTHER",
  NOT_REVIEWED: "STARTED_NOT_REVIEWED",
};

/**
 * 14-day guarded refunds (user decision):
 * - Courses/cohort seats: within OrderItem.refundableUntil, void once >30% of
 *   content is consumed or the course is completed. Cohort seats additionally
 *   only until the cohort starts, and always when it was cancelled (`courseRefundTerms`).
 * - Projects: all, half or nothing (`projectRefund`).
 * Approval checks both again, as of the moment the learner asked.
 */
export const requestRefund = authActionClient
  .use(rateLimit("refund-request"))
  .inputSchema(
    z.object({
      orderItemId: z.uuid(),
      note: z.string().max(1000).optional(),
      /** The amount the student was shown, in paise. If it is another one by now, nothing is requested. */
      expectedMinor: z
        .string()
        .regex(/^\d{1,18}$/)
        .optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const item = await db.orderItem.findUnique({
      where: { id: parsedInput.orderItemId },
      include: {
        order: true,
        projectRun: true,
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
        let reason: RefundReason = "WITHIN_WINDOW";
        let note = parsedInput.note;
        let amountMinor = item.totalMinor;
        const run = item.projectRun;
        // Under the run's lock, so a mentor assigned, a review given or a kickoff reported at the same
        // moment sees this request or is seen by it.
        if (item.productType === "PROJECT" && run) await lockRun(tx, run.id);
        const askedAt = new Date();
        if (item.productType === "PROJECT") {
          // One that failed is still owed for the amount and moment it was asked for: staff send it again.
          if (await hasOpenRefund(tx, item.id)) {
            throw new ActionError("A refund request is already open for this item.");
          }
          if (!run) throw new ActionError("This project can't be refunded here. Contact support.");
          const state = await tx.projectRun.findUniqueOrThrow({
            where: { id: run.id },
            select: refundStateSelect,
          });
          const refund = projectRefund(state, askedAt);
          if (refund.share === "NONE") {
            throw new ActionError(refundInWords(refund, state, item, askedAt));
          }
          reason = PROJECT_REFUND_REASON[refund.why];
          amountMinor = refundMinor(refund, item.totalMinor);
          if (refund.why === "NO_MENTOR") note = [NO_MENTOR_NOTE, note].filter(Boolean).join(" ");
        } else {
          const terms = courseRefundTerms(await loadCourseRefundState(tx, item.id), askedAt);
          if (terms.blocked) throw new ActionError(terms.blocked);
          if (terms.why === "COHORT_CANCELLED") reason = "COHORT_CANCELLED";
          if (terms.why === "COHORT_MOVED") {
            reason = "OTHER";
            note = [MOVED_NOTE, note].filter(Boolean).join(" ");
          }
          // This request takes the place of one that failed.
          await tx.refund.updateMany({
            where: { orderItemId: item.id, ...OWED_REFUND_WHERE },
            data: { failureClosedAt: askedAt },
          });
        }
        if (parsedInput.expectedMinor && BigInt(parsedInput.expectedMinor) !== amountMinor) {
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
            requestedById: ctx.session.user.id,
            // Approval judges the request as of this moment.
            createdAt: askedAt,
          },
        });
        await notifyStaff(tx, {
          category: "REFUND",
          title: "A refund request waits for you",
          body: `“${item.title}”, order #${item.order.orderNo}. Work on a project stops until you decide.`,
          actionUrl: "/admin/refunds",
        });
        return request;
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
    if (item.projectRun) {
      revalidatePath(`/learn/projects/${item.projectRun.id}`);
    }
    return { ok: true };
  });

/**
 * Admin decision. Approval is a compare-and-swap REQUESTED → PROCESSING, so two
 * admins (or a double click) cannot both reach the provider; the refund itself
 * and its reversals run in `executeRefund`, which is idempotent. A refusal has a reason, which the student reads.
 */
export const decideRefund = adminActionClient
  .inputSchema(
    z.discriminatedUnion("decision", [
      z.object({ refundId: z.uuid(), decision: z.literal("APPROVED") }),
      z.object({ refundId: z.uuid(), decision: z.literal("REJECTED"), reason: refundRefusalSchema }),
    ]),
  )
  .action(async ({ parsedInput, ctx }) => {
    const decided = { decidedById: ctx.session.user.id, decidedAt: new Date() };

    if (parsedInput.decision === "REJECTED") {
      const { reason } = parsedInput;
      const rejected = await db.$transaction(async (tx) => {
        const asked = await tx.refund.findUnique({
          where: { id: parsedInput.refundId },
          select: {
            id: true,
            createdAt: true,
            reason: true,
            orderItem: {
              select: {
                title: true,
                order: { select: { userId: true } },
                projectRun: { select: { id: true } },
              },
            },
          },
        });
        const run = asked?.orderItem?.projectRun;
        if (run) await lockRun(tx, run.id);
        const { count } = await tx.refund.updateMany({
          // A payment held by fulfilment bought nothing, so rejecting it would keep money for nothing.
          where: {
            id: parsedInput.refundId,
            status: "REQUESTED",
            ...REFUND_OF_APPLIED_PAYMENT,
          },
          data: { status: "REJECTED", ...decided, refusalReason: reason },
        });
        if (count !== 1 || !asked?.orderItem) return null;
        const { title, order } = asked.orderItem;
        await notify(tx, {
          userId: order.userId,
          kind: "payment",
          category: "REFUND",
          // For a cancelled cohort we asked for them.
          title: asked.reason === "COHORT_CANCELLED" ? "Your refund was refused" : "Your refund request was refused",
          body: `“${title}”: ${reason}\nIf you don't agree, your orders page says what you can do.`,
          actionUrl: "/learn/orders",
          dedupeKey: eventNoticeKey("refund-refused", asked.id),
        });
        await queueEventEmail(tx, "refund-refused", asked.id);
        if (run) {
          const actor = { userId: ctx.session.user.id, kind: "ADMIN" as const };
          await resumeAfterRefund(tx, run.id, asked, actor, decided.decidedAt);
        }
        return { projectRunId: run?.id };
      });
      if (!rejected) {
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
      revalidatePath("/learn/orders");
      if (rejected.projectRunId) revalidatePath(`/learn/projects/${rejected.projectRunId}`);
      return { ok: true, status: "rejected" as const };
    }

    // Eligibility is re-checked in the transaction that claims the refund: a
    // project may have been finalised since the learner asked.
    // The run row lock orders this against `finalizeProjectRun`, which
    // refuses while a refund is open.
    const claimed = await db.$transaction(async (tx) => {
      const refund = await tx.refund.findFirst({
        where: { id: parsedInput.refundId, status: "REQUESTED" },
        select: {
          createdAt: true,
          paymentId: true,
          amountMinor: true,
          orderItem: { select: { id: true, productType: true, totalMinor: true } },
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
      if (refund.orderItem?.productType === "PROJECT") {
        const run = await tx.projectRun.findFirst({
          where: { orderItemId: refund.orderItem.id },
          select: { id: true },
        });
        if (!run) return "ineligible" as const;
        await lockRun(tx, run.id);
        const state = await tx.projectRun.findUniqueOrThrow({
          where: { id: run.id },
          select: refundStateSelect,
        });
        // As of the request: a learner who asked in time does not lose the refund while staff decide.
        // The amount must still be the one they were promised: never more than the rule gives, nor less.
        const due = refundMinor(
          projectRefund(state, refund.createdAt),
          refund.orderItem.totalMinor,
        );
        if (due !== refund.amountMinor) return "ineligible" as const;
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
        "The rules don't give this amount back: when the student asked, the project was already kicked off or finalised, or something else is on record now. Reject the request instead. The student can ask again if they still get something back.",
      );
    }

    const result = await executeRefund(parsedInput.refundId);
    revalidatePath("/admin/refunds");

    if (result.status === "failed") {
      throw new ActionError(
        `The payment provider declined the refund: ${result.reason} If it is still owed, it is listed under “Did not go out”.`,
      );
    }
    // "pending": the provider did not answer. The refund stays in PROCESSING and
    // the sweeper finishes it; retrying by hand cannot double-refund.
    return {
      ok: true,
      status: result.status === "pending" ? ("pending" as const) : ("processed" as const),
    };
  });

/**
 * A refund that failed, which the buyer is still owed: staff send it again as it was asked for, or close it
 * because the buyer keeps what they bought.
 */
export const settleFailedRefund = adminActionClient
  .inputSchema(z.object({ refundId: z.uuid(), step: z.enum(["RETRY", "CLOSE"]) }))
  .action(async ({ parsedInput, ctx }) => {
    const { refundId, step } = parsedInput;
    const staffUserId = ctx.session.user.id;
    if (step === "CLOSE") {
      const blocked = await closeFailedRefund(refundId, staffUserId);
      revalidatePath("/admin/refunds");
      if (blocked) throw new ActionError(blocked);
      return { ok: true, status: "closed" as const };
    }
    const result = await retryFailedRefund(refundId, staffUserId);
    revalidatePath("/admin/refunds");
    if (result.status === "refused") throw new ActionError(result.reason);
    if (result.status === "failed") {
      throw new ActionError(`The refund did not go out again: ${result.reason}`);
    }
    return {
      ok: true,
      status: result.status === "pending" ? ("pending" as const) : ("processed" as const),
    };
  });

/** Staff name a dashboard refund that paid a failed refund back, or that was for something else. */
export const nameProviderRefund = adminActionClient
  .inputSchema(
    z.object({
      refundId: z.uuid(),
      providerRefundRef: z.string().trim().regex(/^rfnd_[A-Za-z0-9]{1,40}$/),
      as: z.enum(["OWED", "OTHER"]),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const blocked = await settleByProviderRefund({
      ...parsedInput,
      staffUserId: ctx.session.user.id,
    });
    revalidatePath("/admin/refunds");
    if (blocked) throw new ActionError(blocked);
    return { ok: true };
  });
