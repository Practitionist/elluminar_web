"use server";

import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { leaveToFinished } from "@/lib/commerce/cohort-refunds";
import { courseRefundBlocker, loadCourseRefundState } from "@/lib/commerce/course-refund";
import { lockPayment, refundHold } from "@/lib/commerce/dispute-hold";
import {
  projectRefund,
  refundMinor,
  refundStateSelect,
} from "@/lib/commerce/project-refund";
import { askForRefund } from "@/lib/commerce/refund-request";
import { isStartedByStaff } from "@/lib/commerce/refund-terms";
import {
  closeFailedRefund,
  executeRefund,
  retryFailedRefund,
  settleByProviderRefund,
} from "@/lib/commerce/refunds";
import { db } from "@/lib/db";
import { eventNoticeKey, queueEventEmail } from "@/lib/event-emails";
import { resumeAfterRefund } from "@/lib/learning/due-dates";
import { lockRun } from "@/lib/learning/project-runs";
import { notify } from "@/lib/notices";
import { getPaymentProvider } from "@/lib/payments";
import { ActionError, adminActionClient, authActionClient, rateLimit } from "@/lib/safe-action";
import { refundRefusalSchema } from "@/lib/validation/refund";

/** Not a payment that fulfilment held back whole (`holdForRefund`), which names no order item. */
const REFUND_OF_APPLIED_PAYMENT = { orderItemId: { not: null } };

/**
 * A buyer asks (`askForRefund`). 14-day guarded refunds (user decision):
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
  .action(async ({ parsedInput: { expectedMinor, ...input }, ctx }) => {
    const { projectRunId } = await askForRefund({
      ...input,
      buyerId: ctx.session.user.id,
      expectedMinor: expectedMinor === undefined ? undefined : BigInt(expectedMinor),
    });
    revalidatePath("/learn/orders");
    if (projectRunId) revalidatePath(`/learn/projects/${projectRunId}`);
    return { ok: true };
  });

/**
 * Staff start the refund of one item for its buyer, also where the rules give nothing back. It waits on the Refunds page
 * like any other. Never of an order of their own.
 */
export const startRefund = adminActionClient
  .inputSchema(z.object({ orderItemId: z.uuid(), reason: refundRefusalSchema }))
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId } = await askForRefund({ ...parsedInput, staffId: ctx.session.user.id });
    for (const path of ["/admin/refunds", "/admin/orders", "/admin/accounts", "/learn/orders"]) revalidatePath(path);
    if (projectRunId) revalidatePath(`/learn/projects/${projectRunId}`);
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
            requestedById: true,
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
        const byStaff = isStartedByStaff(asked, order.userId);
        await notify(tx, {
          userId: order.userId,
          kind: "payment",
          category: "REFUND",
          title: byStaff
            ? "We are not refunding this after all"
            : // For a cancelled cohort we asked for them.
              asked.reason === "COHORT_CANCELLED"
              ? "Your refund was refused"
              : "Your refund request was refused",
          body: byStaff
            ? `We had started a refund of “${title}” and stopped it. You keep what you bought. Why: ${reason}`
            : `“${title}”: ${reason}\nIf you don't agree, your orders page says what you can do.`,
          actionUrl: "/learn/orders",
          dedupeKey: eventNoticeKey("refund-refused", asked.id),
        });
        // Nobody wrote to the buyer when staff started it, so nobody writes when they stop it.
        if (!byStaff) await queueEventEmail(tx, "refund-refused", asked.id);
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
          requestedById: true,
          orderItem: {
            select: { id: true, productType: true, totalMinor: true, order: { select: { userId: true } } },
          },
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
      const buyerId = refund.orderItem?.order.userId;
      const byStaff = buyerId !== undefined && isStartedByStaff(refund, buyerId);
      if (byStaff && buyerId === ctx.session.user.id) return "own" as const;
      const run =
        refund.orderItem?.productType === "PROJECT"
          ? await tx.projectRun.findFirst({ where: { orderItemId: refund.orderItem.id }, select: { id: true } })
          : null;
      if (run) await lockRun(tx, run.id);
      if (byStaff) {
        // Beyond the buyer's own rules, and always the whole item.
        if (refund.amountMinor !== refund.orderItem!.totalMinor) return "ineligible" as const;
      } else if (refund.orderItem?.productType === "PROJECT") {
        if (!run) return "ineligible" as const;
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
        if (await leaveToFinished(tx, parsedInput.refundId, decided.decidedAt)) return "left-to-buyer" as const;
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
    if (claimed === "own") {
      throw new ActionError("This refund goes to you, so somebody else on the team has to approve it.");
    }
    if (claimed === "left-to-buyer") {
      revalidatePath("/admin/refunds");
      revalidatePath("/learn/orders");
      return { ok: true, status: "left-to-buyer" as const };
    }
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
    if (result.status === "left-to-buyer") {
      revalidatePath("/learn/orders");
      return { ok: true, status: result.status };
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
    if (result.status === "left-to-buyer") {
      throw new ActionError(
        "The student has finished the course since, and a refund would end the certificate. We told them that they can ask for it, so nothing is owed here now.",
      );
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
