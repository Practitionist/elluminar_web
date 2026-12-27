import "server-only";

import * as Sentry from "@sentry/nextjs";

import { takeSoldLinesFromCart } from "@/lib/commerce/cart-lines";
import { issueInvoice } from "@/lib/commerce/invoices";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, saleRecipe } from "@/lib/commerce/ledger-recipes";
import { BRAND } from "@/lib/brand";
import { owningOrderId } from "@/lib/commerce/ownership";
import { seatRefunds } from "@/lib/commerce/course-refund";
import { refundTermsFor } from "@/lib/commerce/refund-terms";
import {
  couponCapReached,
  lockBuyer,
  lockCohortSeats,
  lockCouponUsage,
  offSaleItemWhere,
} from "@/lib/commerce/reservations";
import { reissueCourseCredentialAfterRepurchase } from "@/lib/credentials/issue";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { grantCourseAccess } from "@/lib/learning/access-grants";
import { istDay } from "@/lib/ist";
import { movedWords } from "@/lib/learning/cohort-notices";
import { formatMoney } from "@/lib/money";
import { sanitizeName, titleForEmail } from "@/lib/names";

import type { Prisma } from "@/generated/prisma/client";
import type { PaymentMethod, ProviderMode } from "@/generated/prisma/enums";
import { notify } from "@/lib/notices";
import { mentorWanted, notifyStaff } from "@/lib/observability/staff-notice";
import { whoGets } from "@/lib/notices/choices";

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
  /** This call granted access. `paymentId` is null for a free order. */
  | {
      outcome: "fulfilled";
      orderId: string;
      paymentId: string | null;
      courseEnrollmentIds: string[];
      /** What the buyer is told about cohorts that were moved after they had ordered (`movedBeforePayment`). */
      moved: string[];
    }
  /** Another call (webhook or browser) already granted it for this payment. */
  | { outcome: "already-fulfilled"; orderId: string }
  /** No checkout of ours matches this provider order (e.g. a subscription charge). */
  | { outcome: "unknown-order" }
  /** Money arrived that cannot be applied to the order. Nothing was granted. */
  | { outcome: "orphan"; orderId: string }
  /**
   * A payment for something the buyer already has or that was taken off sale meanwhile, or a late one that would have used
   * a coupon again. Nothing was granted; staff have the refund to approve.
   */
  | { outcome: "held-for-refund"; orderId: string; heldNow: boolean };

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

/** A cohort was cancelled between the check for things off sale and the cohort's lock. Nothing is written. */
class CohortCancelledError extends Error {}

/** Dozens of round trips per order; Prisma's 5s default is too tight. */
const FULFILLMENT_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

/** Orders a late capture may still be applied to — see the CAS in `claimPaidOrder`. */
const PAYABLE_ORDER_STATUSES = ["PENDING_PAYMENT", "FAILED", "EXPIRED"] as const;

/**
 * Idempotent order fulfillment — called from the payment webhook and from the
 * browser callback (a fast path so the buyer doesn't wait on webhook delivery).
 * Marks the order paid, grants course access and project runs, writes
 * seller/platform ledger entries, and issues the invoice.
 *
 * `expectedUserId` is passed by the browser path: the order must belong to the
 * signed-in caller, and a mismatch reads exactly like an unknown order.
 */
export async function fulfillCapturedPayment(
  input: CapturedPayment,
  opts: { expectedUserId?: string } = {},
): Promise<FulfillmentOutcome> {
  const attempt = () => fulfillTx((tx) => claimPaidOrder(tx, input, opts));
  // The second look sees the cancelled cohort before it claims anything, and holds the payment for a refund.
  const result = await attempt().catch((err: unknown) => {
    if (err instanceof CohortCancelledError) return attempt();
    throw err;
  });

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

  if (result.outcome === "held-for-refund" && result.heldNow) {
    Sentry.captureMessage("a payment could not be applied to its order: approve its refund", {
      level: "error",
      tags: { area: "fulfillment" },
      extra: {
        orderId: result.orderId,
        providerOrderRef: input.providerOrderRef,
        providerPaymentRef: input.providerPaymentRef,
        amountMinor: input.paidAmountMinor.toString(),
        where: "/admin/refunds",
      },
    });
  }

  if (result.outcome === "fulfilled") await afterFulfilment(result);
  return result;
}

/**
 * Completes an order that costs nothing, with no provider and no payment: a free course, or one a
 * coupon takes to zero. `place` creates the order in this same transaction, or returns the order an
 * earlier click or another tab already completed. The buyer's row is locked first, so `place` sees
 * everything their other free checkouts have committed.
 */
export async function fulfillFreeOrder(
  userId: string,
  place: (
    tx: Prisma.TransactionClient,
  ) => Promise<{ placedOrderId: string } | { doneOrderId: string }>,
): Promise<{ orderId: string }> {
  const result = await fulfillTx(async (tx) => {
    await lockBuyer(tx, userId);
    const placed = await place(tx);
    return "doneOrderId" in placed
      ? { settled: { outcome: "already-fulfilled", orderId: placed.doneOrderId } }
      : claimFreeOrder(tx, placed.placedOrderId, userId);
  });
  if (result.outcome === "fulfilled") {
    // The student is enrolled by now, and no webhook would come back to say so after an error.
    await afterFulfilment(result).catch((err) =>
      Sentry.captureException(err, {
        tags: { area: "fulfillment" },
        extra: { orderId: result.orderId },
      }),
    );
  }
  if (!("orderId" in result)) throw new Error("a free order ended without an order");
  return { orderId: result.orderId };
}

/** What follows the commit: a failure here never undoes the order. */
async function afterFulfilment(result: Extract<FulfillmentOutcome, { outcome: "fulfilled" }>) {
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
  if (order && (await whoGets("payment", "EMAIL", [order.userId])).has(order.userId)) {
    await sendEmail({
      kind: "payment",
      to: order.user.email,
      subject: result.paymentId
        ? `Receipt — order #${order.orderNo}`
        : `You're enrolled — order #${order.orderNo}`,
      text: [
        `Hi ${sanitizeName(order.user.name, "there")},`,
        "",
        result.paymentId ? "Thanks for your purchase! You're in." : "You're in. There was nothing to pay.",
        "",
        ...order.items.map((i) => `• ${titleForEmail(i.title)} — ${formatMoney(i.totalMinor)}`),
        ...result.moved.flatMap((words) => ["", words]),
        "",
        `Total: ${formatMoney(order.totalMinor)}${order.taxMinor > 0n ? ` (includes ${formatMoney(order.taxMinor)} GST)` : ""}`,
        "",
        "Start here: " + (process.env.NEXT_PUBLIC_APP_URL ?? "") + "/learn",
        ...(result.paymentId ? refundTermsFor(order.items) : []),
      ].join("\n"),
      why: `You got this email because you placed an order on ${BRAND.name}.`,
      action: { label: "Start learning", url: (process.env.NEXT_PUBLIC_APP_URL ?? "") + "/learn" },
    }).catch((err) => {
      // `sendEmail` has already reported it (throttled); one report per
      // order here would spend the quota on a single missing key.
      console.error("[receipt email]", { orderId: order.id }, err);
    });
  }
}

/** The billing address on the order as printed lines, or null when none was given. */
function billingAddress(order: {
  billingAddressLine1: string | null;
  billingAddressLine2: string | null;
  billingCity: string | null;
  billingPostalCode: string | null;
}): string | null {
  const city = [order.billingCity, order.billingPostalCode].filter(Boolean).join(" ");
  const lines = [order.billingAddressLine1, order.billingAddressLine2, city].filter(Boolean);
  return lines.length > 0 ? lines.join("\n") : null;
}

const orderToFulfil = { include: { items: true, user: true } } as const;

/** Either an order this transaction has just moved to PAID, or an answer that ends here. */
type Claim =
  | { settled: FulfillmentOutcome }
  | {
      order: Prisma.OrderGetPayload<typeof orderToFulfil>;
      /** Null for an order whose total is zero: no money moved, so there is no payment. */
      payment: { id: string; providerPaymentRef: string } | null;
    };

/** Finds the order a captured payment pays for, and moves it to PAID once. */
async function claimPaidOrder(
  tx: Prisma.TransactionClient,
  input: CapturedPayment,
  opts: { expectedUserId?: string },
): Promise<Claim> {
  const payment = await tx.payment.findUnique({
    where: {
      provider_providerOrderRef: {
        provider: input.provider,
        providerOrderRef: input.providerOrderRef,
      },
    },
    include: { order: orderToFulfil },
  });
  const order = payment?.order;
  if (!payment || !order) return { settled: { outcome: "unknown-order" } };
  if (opts.expectedUserId && order.userId !== opts.expectedUserId) {
    return { settled: { outcome: "unknown-order" } };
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

  // The buyer's lock comes first, as in the checkout (the lock order is in this directory's AGENTS.md): of two orders
  // paid at once, the second sees what the first gave. Then the order's, so a capture that is held for a refund is held once, whichever of the webhook and the browser arrives first.
  await lockBuyer(tx, order.userId);
  await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${order.id}::uuid FOR UPDATE`;
  const held = await holdForRefund(tx, order.id, payment.id, input);
  if (held) return { settled: { outcome: "held-for-refund", orderId: order.id, heldNow: held === "now" } };

  // Compare-and-swap: the status decides between the webhook and the browser callback. The loser blocks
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
    if (applied) return { settled: { outcome: "already-fulfilled", orderId: order.id } };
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
    return { settled: { outcome: "orphan", orderId: order.id } };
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
  return { order, payment: { id: payment.id, providerPaymentRef: input.providerPaymentRef } };
}

/**
 * Moves an order that costs nothing to PAID once. The conditions are read from the stored rows, so an
 * order with anything to pay, or with a project in it, can never be completed without a payment.
 */
async function claimFreeOrder(
  tx: Prisma.TransactionClient,
  orderId: string,
  userId: string,
): Promise<Claim> {
  const claimed = await tx.order.updateMany({
    where: {
      id: orderId,
      userId,
      status: "PENDING_PAYMENT",
      totalMinor: 0n,
      payments: { none: {} },
      items: {
        some: {},
        // Off sale: staff took it down between the price and this moment.
        none: { OR: [{ totalMinor: { gt: 0n } }, { productType: "PROJECT" }, offSaleItemWhere] },
      },
    },
    data: { status: "PAID", paidAt: new Date() },
  });
  if (claimed.count !== 1) throw new Error(`order ${orderId} cannot be completed without a payment`);
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, ...orderToFulfil });
  return { order, payment: null };
}

/** Gives what the claimed order bought, in the transaction that claimed it. */
async function fulfillTx(
  claim: (tx: Prisma.TransactionClient) => Promise<Claim>,
): Promise<FulfillmentOutcome> {
  return db.$transaction(async (tx) => {
    const claimed = await claim(tx);
    if ("settled" in claimed) return claimed.settled;
    const { order, payment } = claimed;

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
          extra: {
            couponId: order.couponId,
            orderId: order.id,
            cap: reached,
            providerPaymentRef: payment?.providerPaymentRef,
          },
        });
      }
    }

    // Every cohort is locked before anything is granted, in id order, so two orders holding the same two
    // cohorts cannot deadlock.
    const cohortIds = [...new Set(order.items.flatMap((i) => i.cohortId ?? []))].sort();
    for (const cohortId of cohortIds) {
      // Capacity is enforced at checkout. An order paid after its hold expired may find the cohort full.
      // One person takes one seat however many orders they pay, so the seat is honoured, but it must
      // not pass silently.
      const seats = await lockCohortSeats(tx, cohortId, order.userId);
      if (seats?.status === "CANCELLED") throw new CohortCancelledError(cohortId);
      if (seats?.capacity != null && seats.taken >= seats.capacity) {
        Sentry.captureMessage("cohort oversold — seat honoured past capacity", {
          level: "warning",
          tags: { area: "fulfillment" },
          extra: {
            cohortId,
            capacity: seats.capacity,
            taken: seats.taken,
            orderId: order.id,
            providerPaymentRef: payment?.providerPaymentRef,
          },
        });
      }
    }

    // Before the grants, as in a free checkout, so the two take their locks in one order.
    if (payment) await takeSoldLinesFromCart(tx, order);

    const courseEnrollmentIds: string[] = [];
    for (const item of order.items) {
      // Per-item claim: an item is granted at most once even if a future path
      // re-enters fulfilment for an order whose status was reset.
      const itemClaimed = await tx.orderItem.updateMany({
        where: { id: item.id, fulfillmentStatus: "PENDING" },
        data: {
          fulfillmentStatus: "FULFILLED",
          refundableUntil:
            // Nothing was paid for a free item, so it has no refund window.
            item.refundWindowDays > 0 && item.totalMinor > 0n
              ? new Date(Date.now() + item.refundWindowDays * 86400_000)
              : null,
        },
      });
      if (itemClaimed.count === 0) continue;

      // A purchase is access for life beside whatever else the learner holds, so a licence or a
      // subscription ending later cannot take it away.
      const grant = { source: "PURCHASE", orderItemId: item.id } as const;
      if (item.productType === "COURSE") {
        // A seat opens its cohort and nothing else; without one the self-paced course opens.
        const enrollment = await grantCourseAccess(tx, {
          userId: order.userId,
          courseId: item.productId,
          cohortId: item.cohortId,
          grant,
          expiresAt: null,
        });
        courseEnrollmentIds.push(enrollment.id);
      }

      if (item.productType === "PROJECT") {
        if (!item.projectVersionId || !item.sellerOrganizationId) {
          throw new Error(`Order item ${item.id} names no project version or no seller.`);
        }
        await tx.projectRun.create({
          data: {
            sellerOrganizationId: item.sellerOrganizationId,
            projectId: item.productId,
            userId: order.userId,
            orderItemId: item.id,
            source: "PURCHASE",
            requestedMentorLevel: item.mentorLevel,
            // As sold: a newer version may have been approved since the checkout.
            projectVersionId: item.projectVersionId,
          },
        });
      }

      // Cash in, any GST owed, seller earnings owed, platform fee earned — one balanced transaction. A
      // free item has no lines, so nothing is posted for it.
      await postLedgerTransaction(tx, {
        kind: "SALE",
        idempotencyKey: ledgerKeys.sale(item.id),
        currency: order.currency,
        lines: saleRecipe(item),
        paymentId: payment?.id,
        orderItemId: item.id,
        memo: item.title,
      });
    }

    // An invoice bills a sale; nothing was sold for zero.
    if (payment) {
      await issueInvoice(tx, {
        target: { orderId: order.id },
        paymentId: payment.id,
        currency: order.currency,
        buyer: {
          name: order.billingName,
          address: billingAddress(order),
          gstin: order.billingGstin,
          stateCode: order.placeOfSupplyStateCode,
        },
        lines: order.items.map((i) => ({
          orderItemId: i.id,
          description: i.title,
          quantity: i.quantity,
          totalMinor: i.totalMinor,
          taxMinor: i.taxMinor,
          taxRateBps: i.taxRateBps,
        })),
      });
    }

    const projects = order.items.filter((i) => i.productType === "PROJECT");
    if (projects.length > 0) await notifyStaff(tx, mentorWanted(projects.map((i) => i.title)));

    const moved = await movedBeforePayment(tx, order.items, new Date());
    await notify(tx, {
      userId: order.userId,
      kind: "payment",
      category: "ORDER",
      title: payment ? "Purchase confirmed" : "You're enrolled",
      body: [`Order #${order.orderNo} — you're in! Your items are ready in your dashboard.`, ...moved].join("\n"),
      actionUrl: moved.length > 0 ? "/learn/orders" : "/learn",
    });

    return {
      outcome: "fulfilled",
      orderId: order.id,
      paymentId: payment?.id ?? null,
      courseEnrollmentIds,
      moved,
    };
  }, FULFILLMENT_TX_OPTIONS);
}

/**
 * What a buyer has to know whose cohort got another start between their order and their payment. Nobody told them at the
 * move, because they were not in the cohort yet, and it is told once, with the payment. The caller holds the cohorts' locks,
 * so a move that comes now is told by itself.
 */
async function movedBeforePayment(
  tx: Prisma.TransactionClient,
  items: Array<{ id: string; title: string; cohortId: string | null; totalMinor: bigint; createdAt: Date }>,
  now: Date,
): Promise<string[]> {
  const words: string[] = [];
  for (const item of items) {
    if (!item.cohortId) continue;
    const moves = await tx.cohortMove.findMany({
      where: { cohortId: item.cohortId, createdAt: { gt: item.createdAt } },
      orderBy: { createdAt: "asc" },
    });
    const [first, last] = [moves[0], moves.at(-1)];
    // Moved, and moved back: it starts on the day they ordered it for.
    if (!first || !last || istDay(first.fromStartsAt) === istDay(last.toStartsAt)) continue;
    const refund = item.totalMinor > 0n ? (await seatRefunds(tx, [item.id], now)).get(item.id)! : null;
    words.push(
      `“${titleForEmail(item.title)}” was moved after you had ordered it. ${movedWords(
        { fromStartsAt: first.fromStartsAt, toStartsAt: last.toStartsAt },
        refund,
      ).join(" ")}`,
    );
  }
  return words;
}

/**
 * Holds a capture for staff to refund instead of fulfilling it, in three cases. Every other late payment is honoured.
 *
 * - The buyer already has something in it, so the checkout would refuse it now (`owningOrderId`): they paid another
 *   order while this payment was on its way. The whole order is returned, also what they did not have yet.
 * - Staff took something in the order off sale, or its cohort was cancelled, while it was being paid: the provider's
 *   order cannot be cancelled, so the money can still arrive. The whole order is returned, also what was still for sale in it.
 * - The order's hold had expired and its buyer has since used the coupon as often as they may. Without this, someone
 *   could open one discounted checkout after another, let each expire, and pay them all.
 *
 * Returns null, or whether this call held the payment ("now") or an earlier one did.
 *
 * The request is a refund of the whole payment that names no order item: there was no sale to reverse,
 * so approving it returns the money and touches nothing else. The caller holds the buyer's and the order's lock.
 */
async function holdForRefund(
  tx: Prisma.TransactionClient,
  orderId: string,
  paymentId: string,
  input: CapturedPayment,
): Promise<"now" | "before" | null> {
  const held = await tx.refund.count({ where: { paymentId, orderItemId: null } });
  if (held > 0) return "before";

  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { orderNo: true, userId: true, status: true, expiresAt: true, couponId: true, items: true },
  });
  // An order that is paid already is none of this function's business.
  if (!PAYABLE_ORDER_STATUSES.some((status) => status === order.status)) return null;
  const offSale = (await tx.orderItem.count({ where: { orderId, ...offSaleItemWhere } })) > 0;
  const cancelled = await tx.orderItem.findFirst({
    where: { orderId, cohort: { status: "CANCELLED" } },
    select: { title: true },
  });
  let owned: string | null = null;
  for (const item of offSale ? [] : order.items) {
    if (await owningOrderId(tx, order.userId, item)) {
      owned = item.title;
      break;
    }
  }
  if (!offSale && owned === null) {
    const expired =
      order.status === "EXPIRED" ||
      (order.status === "PENDING_PAYMENT" && order.expiresAt !== null && order.expiresAt <= new Date());
    if (!expired || !order.couponId) return null;
    const usage = await lockCouponUsage(tx, order.couponId, order.userId, orderId);
    if (couponCapReached(usage) !== "user") return null;
  }

  const reason = offSale
    ? {
        note: `Paid after ${cancelled ? "a cohort" : "something"} in this order was ${cancelled ? "cancelled" : "taken off sale"}. Nothing was given for it.`,
        body: `${cancelled ? `“${cancelled.title}”` : "Something"} in order #${order.orderNo} was ${cancelled ? "cancelled" : "taken off sale"} before your payment arrived. We're refunding the order in full.`,
        change: { field: "why", after: cancelled ? "cohort-cancelled" : "off-sale" },
      }
    : owned !== null
      ? {
          note: "Paid when the buyer already had something in this order from another one. Nothing was given for it.",
          body: `When your payment for order #${order.orderNo} arrived, you already had “${owned}” from another order. So you don't pay twice, we gave nothing for order #${order.orderNo} and are refunding it in full.${
            order.items.length > 1 ? " If you still want something else that was in it, you can buy that again." : ""
          }`,
          change: { field: "why", after: "already-bought" },
        }
      : {
          note: "Paid after the checkout expired, when the buyer had already used its coupon as often as allowed. Nothing was given for it.",
          body: `Your payment for order #${order.orderNo} arrived after the checkout had expired, and you had already used its coupon. We're refunding it in full.`,
          change: { field: "couponId", after: order.couponId },
        };
  await tx.payment.update({
    where: { id: paymentId },
    data: {
      status: "CAPTURED",
      providerPaymentRef: input.providerPaymentRef,
      capturedAt: new Date(),
      method: input.method,
    },
  });
  await tx.order.updateMany({
    where: { id: orderId, status: "PENDING_PAYMENT" },
    data: { status: "EXPIRED" },
  });
  await tx.refund.create({
    data: {
      paymentId,
      kind: "ORDER",
      amountMinor: input.paidAmountMinor,
      currency: input.currency,
      reason: "OTHER",
      note: reason.note,
    },
  });
  await tx.auditLog.create({
    data: {
      actorKind: "SYSTEM",
      action: "payment.held_for_refund",
      entityType: "Order",
      entityId: orderId,
      changes: {
        create: [
          { field: "providerPaymentRef", after: input.providerPaymentRef },
          { field: "paidAmountMinor", after: input.paidAmountMinor.toString() },
          reason.change,
        ],
      },
    },
  });
  await notify(tx, {
    userId: order.userId,
    kind: "payment",
    category: "REFUND",
    title: "We're returning a payment",
    body: reason.body,
    actionUrl: "/learn/orders",
  });
  await notifyStaff(tx, {
    category: "REFUND",
    title: "A payment has to be returned",
    body: `Order #${order.orderNo}: it was paid, and nothing was given for it. Approve its refund.`,
    actionUrl: "/admin/refunds",
  });
  return "now";
}
