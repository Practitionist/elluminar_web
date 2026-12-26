import "server-only";

import * as Sentry from "@sentry/nextjs";

import { invoiceAmounts } from "@/lib/commerce/gst";
import { nextInvoiceNumber, postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, saleRecipe } from "@/lib/commerce/ledger-recipes";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { formatMoney } from "@/lib/money";
import { sanitizeName } from "@/lib/names";

import type { Prisma } from "@/generated/prisma/client";
import type { PaymentMethod } from "@/generated/prisma/enums";

/** The platform's GST registration is not configured yet: invoices carry no seller GSTIN and split tax intra-state. */
export const PLATFORM_GST = { sellerGstin: null, supplierStateCode: null } as const;

/** What the provider told us about a captured payment — never what a caller claimed. */
export type CapturedPayment = {
  provider: "RAZORPAY";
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
  | { outcome: "fulfilled"; orderId: string; paymentId: string }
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

/** Dozens of round trips per order; Prisma's 5s default is too tight. */
const FULFILLMENT_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

/** Orders a late capture may still be applied to — see the CAS in `fulfillTx`. */
const PAYABLE_ORDER_STATUSES = ["PENDING_PAYMENT", "FAILED", "EXPIRED"] as const;

/**
 * Idempotent order fulfillment — called from the payment webhook and from the
 * browser callback (a fast path so the buyer doesn't wait on webhook delivery).
 * Marks the order paid, fans out enrollments/project instances, writes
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

      if (item.itemType === "COURSE" && item.courseId) {
        const course = await tx.course.findUniqueOrThrow({
          where: { id: item.courseId },
          select: { organizationId: true },
        });
        // find-then-create: the composite unique includes a nullable cohortId,
        // so upsert can't target it (and a thrown statement would abort the tx).
        const existing = await tx.enrollment.findFirst({
          where: { userId: order.userId, courseId: item.courseId, cohortId: null },
        });
        if (existing) {
          // A purchase is lifetime access: the grant the row held before (a
          // subscription, a licence, their expiry) is cleared, or that grant's
          // lapse would later expire what was paid for. Progress, completion and
          // a program link stay — they are the learner's history, and fan-out
          // links a lifetime purchase to a program the same way (adopt).
          await tx.enrollment.update({
            where: { id: existing.id },
            data: {
              status: existing.completedAt ? "COMPLETED" : "ACTIVE",
              orderItemId: item.id,
              source: "PURCHASE",
              expiresAt: null,
              subscriptionId: null,
              orgLicenseId: null,
            },
          });
        } else {
          await tx.enrollment.create({
            data: {
              organizationId: course.organizationId,
              userId: order.userId,
              courseId: item.courseId,
              source: "PURCHASE",
              orderItemId: item.id,
            },
          });
        }
      }

      if (item.itemType === "COHORT_SEAT" && item.cohortId) {
        const cohort = await tx.cohort.findUniqueOrThrow({ where: { id: item.cohortId } });
        const dup = await tx.enrollment.findFirst({
          where: { userId: order.userId, courseId: cohort.courseId, cohortId: cohort.id },
        });
        if (!dup) {
          // Capacity is enforced pre-payment in createCheckout. Money has already
          // moved by the time we get here, so an oversell that slipped through the
          // race window is honoured, not refused — but it must not pass silently.
          if (cohort.capacity != null) {
            const taken = await tx.enrollment.count({ where: { cohortId: cohort.id } });
            if (taken >= cohort.capacity) {
              Sentry.captureMessage("cohort oversold — seat honoured past capacity", {
                level: "warning",
                tags: { area: "fulfillment" },
                extra: {
                  cohortId: cohort.id,
                  capacity: cohort.capacity,
                  taken,
                  orderId: order.id,
                },
              });
            }
          }
          await tx.enrollment.create({
            data: {
              organizationId: cohort.organizationId,
              userId: order.userId,
              courseId: cohort.courseId,
              cohortId: cohort.id,
              source: "PURCHASE",
              orderItemId: item.id,
            },
          });
        }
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

    await issueTaxInvoice(tx, { paymentId: payment.id, order });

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

    return { outcome: "fulfilled", orderId: order.id, paymentId: payment.id };
  }, FULFILLMENT_TX_OPTIONS);
}

type Tx = Prisma.TransactionClient;

/** The GST tax invoice for a paid order, one line per order item. */
async function issueTaxInvoice(
  tx: Tx,
  input: {
    paymentId: string;
    order: {
      currency: string;
      billingName: string;
      billingGstin: string | null;
      placeOfSupplyStateCode: string | null;
      items: Array<{
        id: string;
        titleSnapshot: string;
        quantity: number;
        totalMinor: bigint;
        taxMinor: bigint;
        taxRateBps: number;
      }>;
    };
  },
) {
  const { order } = input;
  const amounts = invoiceAmounts(
    order.items.map((i) => ({
      orderItemId: i.id,
      description: i.titleSnapshot,
      quantity: i.quantity,
      totalMinor: i.totalMinor,
      taxMinor: i.taxMinor,
      taxRateBps: i.taxRateBps,
    })),
    {
      supplierStateCode: PLATFORM_GST.supplierStateCode,
      placeOfSupplyStateCode: order.placeOfSupplyStateCode,
    },
  );
  await tx.invoice.create({
    data: {
      kind: "TAX_INVOICE",
      paymentId: input.paymentId,
      number: await nextInvoiceNumber(tx, "INV"),
      series: "INV",
      currency: order.currency,
      sellerGstin: PLATFORM_GST.sellerGstin,
      buyerName: order.billingName,
      buyerGstin: order.billingGstin,
      placeOfSupplyStateCode: order.placeOfSupplyStateCode,
      taxableMinor: amounts.taxableMinor,
      cgstMinor: amounts.cgstMinor,
      sgstMinor: amounts.sgstMinor,
      igstMinor: amounts.igstMinor,
      totalMinor: amounts.totalMinor,
      lines: { create: amounts.lines },
    },
  });
}
