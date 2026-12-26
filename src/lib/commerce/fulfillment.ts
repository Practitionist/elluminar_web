import "server-only";

import * as Sentry from "@sentry/nextjs";

import { issueTaxInvoice } from "@/lib/commerce/invoices";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, saleRecipe } from "@/lib/commerce/ledger-recipes";
import { couponCapReached, lockCohortSeats, lockCouponUsage } from "@/lib/commerce/reservations";
import { reissueCourseCredentialAfterRepurchase } from "@/lib/credentials/issue";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { grantCourseAccess } from "@/lib/learning/access-grants";
import { formatMoney } from "@/lib/money";
import { sanitizeName } from "@/lib/names";

import type { PaymentMethod, ProviderMode } from "@/generated/prisma/enums";

/** What the provider told us about a captured payment — never what a caller claimed. */
export type CapturedPayment = {
  provider: "RAZORPAY";
  /** The provider account it was captured in. A test capture never pays for a live order, or the reverse. */
  mode: ProviderMode;
  /** Signature-verified provider order id. The Order is resolved from this, and only this. */
  providerOrderRef: string;
  providerPaymentRef: string;
  /** Amount the provider reports as paid, in minor units. */
  paidAmountMinor: bigint;
  currency: string;
  method?: PaymentMethod;
};

export type FulfillmentOutcome =
  /** This call granted access. */
  | { outcome: "fulfilled"; orderId: string; paymentId: string; courseEnrollmentIds: string[] }
  /** Another call (webhook or browser) already granted it for this payment. */
  | { outcome: "already-fulfilled"; orderId: string }
  /** No checkout of ours matches this provider order (e.g. a subscription charge). */
  | { outcome: "unknown-order" }
  /** Money arrived that cannot be applied to the order. Nothing was granted. */
  | { outcome: "orphan"; orderId: string };

/** The provider's amount or currency disagrees with our order. Nothing is written. */
export class PaymentMismatchError extends Error {
  constructor(
    readonly detail: {
      orderId: string;
      providerOrderRef: string;
      paidAmountMinor: string;
      expectedAmountMinor: string;
      currency: string;
      expectedCurrency: string;
    },
  ) {
    super("Captured payment does not match the order");
    this.name = "PaymentMismatchError";
  }
}

/** The capture and our payment row are from different provider accounts (test and live). Nothing is written. */
export class PaymentModeMismatchError extends Error {
  constructor(
    readonly detail: { orderId: string; providerOrderRef: string; captured: ProviderMode; expected: string },
  ) {
    super(`A ${detail.captured} capture cannot pay for an order placed in ${detail.expected} mode`);
    this.name = "PaymentModeMismatchError";
  }
}

/** Dozens of round trips per order; Prisma's 5s default is too tight. */
const FULFILLMENT_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

/** Orders a late capture may still be applied to — see the CAS in `fulfillTx`. */
const PAYABLE_ORDER_STATUSES = ["PENDING_PAYMENT", "FAILED", "EXPIRED"] as const;

/**
 * Idempotent order fulfillment — called from the payment webhook and from the
 * browser callback (a fast path so the buyer doesn't wait on webhook delivery).
 * Marks the order paid, grants course access and project runs, writes
 * seller/platform ledger entries, and issues the tax invoice.
 *
 * `expectedUserId` is passed by the browser path: the order must belong to the
 * signed-in caller, and a mismatch reads exactly like an unknown order.
 */
export async function fulfillCapturedPayment(
  input: CapturedPayment,
  opts: { expectedUserId?: string } = {},
): Promise<FulfillmentOutcome> {
  const result = await fulfillTx(input, opts);

  if (result.outcome === "orphan") {
    Sentry.captureMessage(
      "orphan capture — money received that could not be applied; refund manually",
      {
        level: "error",
        tags: { area: "fulfillment" },
        extra: {
          orderId: result.orderId,
          providerOrderRef: input.providerOrderRef,
          providerPaymentRef: input.providerPaymentRef,
        },
      },
    );
  }

  if (result.outcome === "fulfilled") {
    Sentry.logger.info("order fulfilled", {
      orderId: result.orderId,
      paymentId: result.paymentId,
    });
    // A learner who had finished the course before its refund gets a certificate again.
    for (const enrollmentId of result.courseEnrollmentIds) {
      await reissueCourseCredentialAfterRepurchase(enrollmentId).catch((err) =>
        Sentry.captureException(err, { tags: { area: "credential" }, extra: { enrollmentId } }),
      );
    }
    // Receipt email outside the transaction — a mail failure never rolls back money.
    const order = await db.order.findUnique({
      where: { id: result.orderId },
      include: { user: true, items: true },
    });
    if (order) {
      await sendEmail({
        to: order.user.email,
        subject: `Receipt — order #${order.orderNo}`,
        text: [
          `Hi ${sanitizeName(order.user.name, "there")},`,
          "",
          "Thanks for your purchase! You're in.",
          "",
          ...order.items.map((i) => `• ${i.titleSnapshot} — ${formatMoney(i.totalMinor)}`),
          "",
          `Total: ${formatMoney(order.totalMinor)} (includes ${formatMoney(order.taxMinor)} GST)`,
          "",
          "Start here: " + (process.env.NEXT_PUBLIC_APP_URL ?? "") + "/learn",
          "14-day refund window on courses; projects refundable until mentor kickoff.",
        ].join("\n"),
      }).catch((err) => {
        // `sendEmail` has already reported it (throttled); one report per
        // order here would spend the quota on a single missing key.
        console.error("[receipt email]", { orderId: order.id }, err);
      });
    }
  }
  return result;
}

async function fulfillTx(
  input: CapturedPayment,
  opts: { expectedUserId?: string },
): Promise<FulfillmentOutcome> {
  return db.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: {
        provider_providerOrderRef: {
          provider: input.provider,
          providerOrderRef: input.providerOrderRef,
        },
      },
      include: { order: { include: { items: true, user: true } } },
    });
    const order = payment?.order;
    if (!payment || !order) return { outcome: "unknown-order" };
    if (opts.expectedUserId && order.userId !== opts.expectedUserId) {
      return { outcome: "unknown-order" };
    }

    if (payment.mode !== input.mode) {
      throw new PaymentModeMismatchError({
        orderId: order.id,
        providerOrderRef: input.providerOrderRef,
        captured: input.mode,
        expected: payment.mode ?? "no",
      });
    }
    // The signature proves the references are Razorpay's; only the amount
    // proves this capture pays for THIS order. Checked before any write.
    if (
      input.paidAmountMinor !== payment.amountMinor ||
      payment.amountMinor !== order.totalMinor ||
      input.currency !== order.currency
    ) {
      throw new PaymentMismatchError({
        orderId: order.id,
        providerOrderRef: input.providerOrderRef,
        paidAmountMinor: input.paidAmountMinor.toString(),
        expectedAmountMinor: order.totalMinor.toString(),
        currency: input.currency,
        expectedCurrency: order.currency,
      });
    }

    // Compare-and-swap, and the first write on purpose: its row lock is what
    // decides between the webhook and the browser callback. The loser blocks
    // here, re-evaluates the predicate once the winner commits, and matches
    // nothing. FAILED and EXPIRED are payable because the provider can still
    // capture on an order we gave up on — refusing would keep the money and
    // grant nothing.
    const claimed = await tx.order.updateMany({
      where: { id: order.id, status: { in: [...PAYABLE_ORDER_STATUSES] } },
      data: { status: "PAID", paidAt: new Date() },
    });
    if (claimed.count === 0) {
      const applied = await tx.payment.findFirst({
        where: {
          orderId: order.id,
          provider: input.provider,
          providerPaymentRef: input.providerPaymentRef,
        },
        select: { id: true },
      });
      if (applied) return { outcome: "already-fulfilled", orderId: order.id };
      // A second, different capture on an order that is already settled.
      await tx.auditLog.create({
        data: {
          actorKind: "SYSTEM",
          action: "payment.orphan_capture",
          entityType: "Order",
          entityId: order.id,
          changes: {
            create: [
              { field: "providerOrderRef", after: input.providerOrderRef },
              { field: "providerPaymentRef", after: input.providerPaymentRef },
              { field: "paidAmountMinor", after: input.paidAmountMinor.toString() },
              { field: "orderStatus", after: order.status },
            ],
          },
        },
      });
      return { outcome: "orphan", orderId: order.id };
    }

    // The one Payment row for this provider order moves to CAPTURED; no second
    // row is created, so "the payment for this order" is never ambiguous.
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "CAPTURED",
        providerPaymentRef: input.providerPaymentRef,
        capturedAt: new Date(),
        method: input.method,
      },
    });

    if (order.couponId) {
      // Caps are enforced at checkout, where an unpaid order holds its use until it expires. An order
      // paid after that is honoured, because the money has arrived, but must not pass silently.
      const reached = couponCapReached(
        await lockCouponUsage(tx, order.couponId, order.userId, order.id),
      );
      if (reached) {
        Sentry.captureMessage("coupon used past its cap — late payment honoured", {
          level: "warning",
          tags: { area: "fulfillment" },
          extra: { couponId: order.couponId, orderId: order.id, cap: reached },
        });
      }
    }

    const courseEnrollmentIds: string[] = [];
    for (const item of order.items) {
      // Per-item claim: an item is granted at most once even if a future path
      // re-enters fulfilment for an order whose status was reset.
      const itemClaimed = await tx.orderItem.updateMany({
        where: { id: item.id, fulfillmentStatus: "PENDING" },
        data: {
          fulfillmentStatus: "FULFILLED",
          refundableUntil:
            item.refundWindowDays > 0
              ? new Date(Date.now() + item.refundWindowDays * 86400_000)
              : null,
        },
      });
      if (itemClaimed.count === 0) continue;

      // A purchase is access for life beside whatever else the learner holds, so a licence or a
      // subscription ending later cannot take it away.
      const grant = { source: "PURCHASE", orderItemId: item.id } as const;
      if (item.itemType === "COURSE" && item.courseId) {
        const enrollment = await grantCourseAccess(tx, {
          userId: order.userId,
          courseId: item.courseId,
          grant,
          expiresAt: null,
        });
        courseEnrollmentIds.push(enrollment.id);
      }

      if (item.itemType === "COHORT_SEAT" && item.cohortId) {
        // Capacity is enforced at checkout. An order paid after its hold expired may find the cohort
        // full; the money has arrived, so the seat is honoured, but it must not pass silently.
        const seats = await lockCohortSeats(tx, item.cohortId, order.userId);
        if (seats?.capacity != null && seats.taken >= seats.capacity) {
          Sentry.captureMessage("cohort oversold — seat honoured past capacity", {
            level: "warning",
            tags: { area: "fulfillment" },
            extra: {
              cohortId: item.cohortId,
              capacity: seats.capacity,
              taken: seats.taken,
              orderId: order.id,
            },
          });
        }
        const cohort = await tx.cohort.findUniqueOrThrow({
          where: { id: item.cohortId },
          select: { courseId: true },
        });
        const enrollment = await grantCourseAccess(tx, {
          userId: order.userId,
          courseId: cohort.courseId,
          cohortId: item.cohortId,
          grant,
          expiresAt: null,
        });
        courseEnrollmentIds.push(enrollment.id);
      }

      if (item.itemType === "PROJECT" && item.projectId) {
        const project = await tx.project.findUniqueOrThrow({
          where: { id: item.projectId },
          select: { organizationId: true },
        });
        await tx.projectInstance.create({
          data: {
            organizationId: project.organizationId,
            projectId: item.projectId,
            userId: order.userId,
            orderItemId: item.id,
            source: "PURCHASE",
            requestedMentorLevel: item.mentorLevel,
          },
        });
      }

      // Cash in, GST owed, seller earnings owed, platform fee earned — one balanced transaction.
      await postLedgerTransaction(tx, {
        kind: "SALE",
        idempotencyKey: ledgerKeys.sale(item.id),
        currency: order.currency,
        lines: saleRecipe(item),
        paymentId: payment.id,
        orderItemId: item.id,
        memo: item.titleSnapshot,
      });
    }

    await issueTaxInvoice(tx, {
      target: { orderId: order.id },
      paymentId: payment.id,
      currency: order.currency,
      buyer: {
        name: order.billingName,
        gstin: order.billingGstin,
        stateCode: order.placeOfSupplyStateCode,
      },
      lines: order.items.map((i) => ({
        orderItemId: i.id,
        description: i.titleSnapshot,
        quantity: i.quantity,
        totalMinor: i.totalMinor,
        taxMinor: i.taxMinor,
        taxRateBps: i.taxRateBps,
      })),
    });

    await tx.cart.updateMany({
      where: { userId: order.userId, status: "ACTIVE" },
      data: { status: "CONVERTED", convertedOrderId: order.id },
    });

    await tx.notification.create({
      data: {
        userId: order.userId,
        category: "ORDER",
        title: "Purchase confirmed",
        body: `Order #${order.orderNo} — you're in! Your items are ready in your dashboard.`,
        actionUrl: "/learn",
      },
    });

    return {
      outcome: "fulfilled",
      orderId: order.id,
      paymentId: payment.id,
      courseEnrollmentIds,
    };
  }, FULFILLMENT_TX_OPTIONS);
}
