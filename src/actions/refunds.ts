"use server";

import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { executeRefund } from "@/lib/commerce/refunds";
import { db } from "@/lib/db";
import { getPaymentProvider } from "@/lib/payments";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { ActionError, adminActionClient, authActionClient, rateLimit } from "@/lib/safe-action";

/**
 * 14-day guarded refunds (user decision):
 * - Courses/cohort seats: within OrderItem.refundableUntil, void once >30% of
 *   content is consumed or a certificate was issued. Cohort seats additionally
 *   only until the cohort starts.
 * - Projects: only while the instance is PENDING_KICKOFF (mentorKickoffAt unset).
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
        enrollmentGrants: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            enrollment: {
              include: {
                lessonProgress: { where: { lesson: { archivedAt: null } } },
                course: { include: { lessons: { where: { archivedAt: null } } } },
              },
            },
          },
        },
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

    let reason: "WITHIN_WINDOW" | "PRE_KICKOFF" = "WITHIN_WINDOW";

    if (item.itemType === "PROJECT") {
      const instance = item.projectInstances[0];
      if (!instance || instance.status !== "PENDING_KICKOFF" || instance.mentorKickoffAt) {
        throw new ActionError("Projects are refundable only before your mentor kickoff call.");
      }
      reason = "PRE_KICKOFF";
    } else {
      if (!item.refundableUntil || item.refundableUntil < new Date()) {
        throw new ActionError("The refund window for this item has closed.");
      }
      const enrollment = item.enrollmentGrants[0]?.enrollment;
      if (enrollment) {
        const totalLessons = enrollment.course.lessons.length;
        const completed = enrollment.lessonProgress.filter((p) => p.status === "COMPLETED").length;
        if (totalLessons > 0 && completed / totalLessons > 0.3) {
          throw new ActionError(
            "Refunds aren't available once more than 30% of the course is completed.",
          );
        }
        if (enrollment.completedAt) {
          throw new ActionError("Completed courses aren't refundable.");
        }
        if (enrollment.cohortId) {
          const cohort = await db.cohort.findUnique({ where: { id: enrollment.cohortId } });
          if (cohort && cohort.startsAt <= new Date()) {
            throw new ActionError("Cohort seats aren't refundable after the cohort starts.");
          }
        }
      }
    }

    const payment = await db.payment.findFirst({
      where: { orderId: item.orderId, status: "CAPTURED" },
    });
    if (!payment) throw new ActionError("No captured payment found for this order.");

    // Two tabs can both pass the "already open" check above; the partial unique
    // index on live refunds per order item is what actually stops the second.
    const refund = await db.refund
      .create({
        data: {
          paymentId: payment.id,
          orderItemId: item.id,
          kind: "ITEM",
          amountMinor: item.totalMinor,
          currency: item.order.currency,
          reason,
          note: parsedInput.note,
          status: "REQUESTED",
          requestedById: ctx.session.user.id,
        },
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
        where: { id: parsedInput.refundId, status: "REQUESTED" },
        data: { status: "REJECTED", ...decided, note: parsedInput.note },
      });
      if (rejected.count !== 1) throw new ActionError("Refund not found or already decided.");
      Sentry.logger.info("refund decided", { refundId: parsedInput.refundId, status: "REJECTED" });
      revalidatePath("/admin/refunds");
      return { ok: true, status: "rejected" as const };
    }

    // Eligibility is re-checked in the transaction that claims the refund: a
    // project may have been kicked off or finalised since the learner asked.
    // The instance row lock orders this against `finalizeProjectInstance`, which
    // refuses while a refund is open.
    const claimed = await db.$transaction(async (tx) => {
      const refund = await tx.refund.findFirst({
        where: { id: parsedInput.refundId, status: "REQUESTED" },
        select: {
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
      if (refund.orderItem?.itemType === "PROJECT") {
        const instances = await tx.$queryRaw<
          Array<{ status: string; mentor_kickoff_at: Date | null }>
        >`SELECT status, mentor_kickoff_at FROM project_instances
          WHERE order_item_id = ${refund.orderItem.id}::uuid FOR UPDATE`;
        if (
          instances.length === 0 ||
          instances.some((i) => i.status !== "PENDING_KICKOFF" || i.mentor_kickoff_at !== null)
        ) {
          return "ineligible" as const;
        }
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
    if (claimed === "ineligible") {
      throw new ActionError(
        "This project has been kicked off or finalised since the refund was requested; reject the request instead.",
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
