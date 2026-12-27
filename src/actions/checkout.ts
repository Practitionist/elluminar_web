"use server";

import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getOrCreateActiveCart } from "@/lib/commerce/cart";
import {
  CART_CHANGED,
  cartLineKey,
  lockActiveCart,
  sameCartLines,
} from "@/lib/commerce/cart-lines";
import { cohortClosedMessage, cohortSeatBlocker } from "@/lib/commerce/cohort-seats";
import { livePaymentProblem } from "@/lib/company";
import { db } from "@/lib/db";
import {
  fulfillCapturedPayment,
  fulfillFreeOrder,
  PaymentMismatchError,
  PaymentModeMismatchError,
} from "@/lib/commerce/fulfillment";
import {
  assertPurchasable,
  resolveCartPricing,
  resolveItemPricing,
  resolveOrderPricing,
  type CartPricing,
} from "@/lib/commerce/pricing";
import { alreadyBought, owningOrderId } from "@/lib/commerce/ownership";
import { paymentsOff } from "@/lib/commerce/payments-off";
import { ORDER_OUT_OF_DATE, REUSE_MIN_LEFT_MS, unpaidOrderBlocker } from "@/lib/commerce/pay-now";
import { REFUND_RULE_VERSION } from "@/lib/commerce/refund-rule";
import {
  couponCapReached,
  hasOpenCohortOrder,
  hasOpenCouponOrder,
  lockBuyer,
  lockCohortSeats,
  lockCouponUsage,
  offSaleItemWhere,
  outdatedOpenOrders,
  releaseUnpaidOrder,
} from "@/lib/commerce/reservations";
import { minusBps, applyBps } from "@/lib/money";
import { getPaymentProvider } from "@/lib/payments";
import { ActionError, authActionClient, rateLimit } from "@/lib/safe-action";
import { couponCodeSchema } from "@/lib/validation/coupon";
import { billingState, gstinSchema, gstStateCodeSchema } from "@/lib/validation/gst";

import type { Prisma } from "@/generated/prisma/client";

/** How long an unpaid order holds its cohort seats and coupon use. */
const ORDER_HOLD_MS = 30 * 60_000;
const CHECKOUT_OVER = "This checkout has ended. Check your cart and try again.";

/**
 * Creates an Order (full snapshot) from the active cart, or from one free course or
 * cohort (`freeItem`), at the prices in the database. With something to pay it stays
 * pending and the answer is the provider checkout payload for the browser (Razorpay
 * modal). With nothing to pay it is completed at once and no provider is called. With `orderId` it pays that unpaid
 * order of the buyer's, or refuses: it never makes another one.
 */
export const createCheckout = authActionClient
  .use(rateLimit("checkout"))
  .inputSchema(
    z.object({
      couponCode: couponCodeSchema.optional(),
      /** "Enrol for free": this one thing, not the cart. Refused if it costs anything. */
      freeItem: z
        .union([z.strictObject({ courseId: z.uuid() }), z.strictObject({ cohortId: z.uuid() })])
        .optional(),
      /** "Pay now" on an unpaid order. */
      orderId: z.uuid().optional(),
      /** Made by the cart page for one visit to the pay button. The same key never makes a second order. */
      requestKey: z.uuid().optional(),
      billingName: z.string().max(120).optional(),
      billingPhone: z.string().max(20).optional(),
      /** The buyer's state is the GST place of supply. A tax invoice needs it; a plain one does not. */
      billingStateCode: gstStateCodeSchema.optional(),
      billingGstin: gstinSchema.optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const provider = getPaymentProvider();
    const mode = provider.mode();
    const { freeItem, requestKey, orderId: payOrderId } = parsedInput;
    const quoteFor = { userId: ctx.session.user.id, couponCode: parsedInput.couponCode };

    // Asked before the cart, which is empty once its order is paid.
    const paidOrder =
      requestKey &&
      (await db.order.findFirst({
        where: { userId: ctx.session.user.id, requestKey, paidAt: { not: null } },
        select: { id: true, totalMinor: true },
      }));
    if (paidOrder) {
      if (paidOrder.totalMinor === 0n) return { status: "enrolled" as const, orderId: paidOrder.id };
      throw new ActionError("You have already paid for this. You'll find it under your orders.");
    }

    let cartId: string | null = null;
    let pricing: CartPricing;
    if (payOrderId) {
      const unpaid = await db.order.findFirst({
        where: { id: payOrderId, userId: ctx.session.user.id },
        include: {
          coupon: { select: { code: true } },
          items: { select: { cohortId: true, product: { select: { status: true } } } },
          payments: { select: { status: true, mode: true } },
        },
      });
      if (!unpaid) throw new ActionError("Order not found.");
      const blocker = unpaidOrderBlocker(unpaid, mode);
      if (blocker) throw new ActionError(blocker);
      pricing = await resolveOrderPricing(unpaid.id, ctx.session.user.id, unpaid.coupon?.code);
      if (pricing.unavailable.length > 0 || pricing.couponRefusal) throw new ActionError(ORDER_OUT_OF_DATE);
    } else if (freeItem) {
      const refused = await assertPurchasable(freeItem);
      if (refused) throw new ActionError(refused);
      pricing = await resolveItemPricing(freeItem, quoteFor);
    } else {
      cartId = (await getOrCreateActiveCart()).id;
      pricing = await resolveCartPricing(cartId, quoteFor);
    }
    const [blocked] = pricing.unavailable;
    if (blocked) {
      throw new ActionError(`${blocked.title}: ${blocked.reason} Remove it from your cart to continue.`);
    }
    if (pricing.lines.length === 0) {
      throw new ActionError(freeItem ? "That isn't available." : "Your cart is empty.");
    }
    // Never charge the full price to someone who asked for a discount.
    if (pricing.couponRefusal) {
      // A second click may arrive just after the first one used the coupon and finished.
      const orderId =
        cartId && (await completedFreeOrderId(db, cartId, ctx.session.user.id, pricing.lines));
      if (orderId) return { status: "enrolled" as const, orderId };
      throw new ActionError(`${pricing.couponRefusal} Remove it to continue.`);
    }
    const free = pricing.totalMinor === 0n;
    if (freeItem && !free) {
      throw new ActionError("That isn't free any more. Reload the page to see its price.");
    }
    if (!free && (!provider.isConfigured() || !mode)) {
      throw new ActionError(paymentsOff("the Razorpay key id or secret is unset or unrecognised"));
    }
    const notReady = free ? null : await livePaymentProblem(mode);
    if (notReady) throw new ActionError(notReady);

    const user = await db.user.findUniqueOrThrow({ where: { id: ctx.session.user.id } });

    const buyer = { email: user.email, name: user.name, phone: user.phone };
    const holdsSomething = pricing.coupon !== null || pricing.lines.some((l) => l.cohortId);

    /**
     * The buyer's unpaid order for exactly this purchase. Paying again after closing the payment window returns to it,
     * and so do a second click and another tab: two of them could both be paid. Read it under the buyer's lock.
     */
    const openOrder = async (tx: Prisma.TransactionClient) => {
      const orders = await tx.order.findMany({
        where: {
          userId: user.id,
          status: "PENDING_PAYMENT",
          id: payOrderId,
          // One that holds a seat or a coupon needs time left to pay it. Any other is honoured late anyway.
          expiresAt: { gt: new Date(Date.now() + (holdsSomething ? REUSE_MIN_LEFT_MS : 0)) },
          couponId: pricing.coupon?.id ?? null,
          totalMinor: pricing.totalMinor,
          // Tax is inside the total, so the total alone would hide a change of the GST setting.
          taxMinor: pricing.taxMinor,
          payments: { some: { status: "CREATED", mode } },
          // Its money would only be sent back (`holdForRefund`).
          items: { none: offSaleItemWhere },
        },
        orderBy: { createdAt: "desc" },
        include: { items: true, payments: { where: { status: "CREATED", mode } } },
      });
      const same = orders.filter((o) => sameLines(o.items, pricing.lines));
      const own = requestKey && (await keyIsUsed(tx)) ? same.filter((o) => o.requestKey === requestKey) : same;
      return own[0] ?? null;
    };
    const keyIsUsed = async (tx: Prisma.TransactionClient) =>
      requestKey !== undefined && (await tx.order.count({ where: { userId: user.id, requestKey } })) > 0;

    // An open order of an older project version, or of something taken off sale, would keep the coupon or the seat for up
    // to 30 minutes. It is released with the new order, unless the buyer has started to pay it or the provider does not say.
    const toRelease: string[] = [];
    if (holdsSomething && !free && !payOrderId) {
      const outdated = await outdatedOpenOrders(db, user.id, {
        couponId: pricing.coupon?.id ?? null,
        cohortIds: pricing.lines.flatMap((l) => l.cohortId ?? []),
      });
      for (const order of outdated) {
        const [payment] = order.payments;
        if (order.payments.length !== 1 || payment!.status !== "CREATED" || payment!.mode !== mode) continue;
        // Without a reference the provider has no order, so nothing can be paid.
        const untouched =
          !payment!.providerOrderRef ||
          (await provider.fetchOrder(payment!.providerOrderRef).then(
            (o) => o.status === "created",
            () => false,
          ));
        if (untouched) toRelease.push(order.id);
      }
    }

    const placeOfSupplyStateCode = billingState({
      gstin: parsedInput.billingGstin,
      stateCode: parsedInput.billingStateCode,
    });
    const placeOrder = async (tx: Prisma.TransactionClient) => {
      // Its order expired, or the cart, a price or the coupon is another now.
      if (await keyIsUsed(tx)) throw new ActionError(CHECKOUT_OVER);
      if (pricing.coupon) {
        const usage = await lockCouponUsage(tx, pricing.coupon.id, user.id);
        // Stopped since the cart was priced, by staff or the studio (`src/lib/commerce/coupon-changes.ts`).
        if (!usage.usable) throw new ActionError("That coupon doesn't work any more. Remove it to continue.");
        const reached = couponCapReached(usage);
        if (reached === "user" || (await hasOpenCouponOrder(tx, pricing.coupon.id, user.id))) {
          throw new ActionError(
            "You've already used this coupon, or have another unpaid checkout that is using it. Finish that one, or try again in 30 minutes.",
          );
        }
        if (reached) throw new ActionError("That coupon has reached its limit. Remove it to continue.");
      }
      // Cohort seats are finite, and refusing after payment would strand a paid learner. In id order,
      // so two carts holding the same two cohorts cannot deadlock.
      const cohortIds = pricing.lines
        .flatMap((l) => l.cohortId ?? [])
        .sort();
      for (const cohortId of cohortIds) {
        const cohort = await lockCohortSeats(tx, cohortId, user.id);
        if (!cohort) throw new ActionError("That cohort is no longer available.");
        const blocked = cohortSeatBlocker(cohort);
        if (blocked === "full") {
          throw new ActionError(`${cohort.name} is full (${cohort.capacity} seats).`);
        }
        if (blocked) throw new ActionError(cohortClosedMessage(cohort.name, blocked));
        if (cohort.capacity != null && (await hasOpenCohortOrder(tx, cohortId, user.id))) {
          throw new ActionError(
            `You have another unpaid checkout holding a seat in ${cohort.name}. Finish that one, or try again in 30 minutes.`,
          );
        }
      }

      const order = await tx.order.create({
        data: {
          userId: user.id,
          requestKey,
          status: "PENDING_PAYMENT",
          currency: "INR",
          subtotalMinor: pricing.subtotalMinor,
          discountMinor: pricing.discountMinor,
          taxMinor: pricing.taxMinor,
          totalMinor: pricing.totalMinor,
          couponId: pricing.coupon?.id,
          billingName: parsedInput.billingName ?? user.name,
          billingEmail: user.email,
          billingPhone: parsedInput.billingPhone ?? user.phone,
          billingGstin: parsedInput.billingGstin,
          billingStateCode: placeOfSupplyStateCode,
          placeOfSupplyStateCode,
          placedAt: new Date(),
          // A free order is completed in this transaction, so it never waits.
          expiresAt: free ? null : new Date(Date.now() + ORDER_HOLD_MS),
        },
      });

      for (const line of pricing.lines) {
        const commissionBps = line.commissionBps ?? pricing.defaultCommissionBps;
        // Seller economics on the taxable (net-of-GST) base.
        const platformFeeMinor = line.sellerOrganizationId
          ? applyBps(line.taxableMinor, commissionBps)
          : null;
        const sellerEarningsMinor = line.sellerOrganizationId
          ? minusBps(line.taxableMinor, commissionBps)
          : null;

        await tx.orderItem.create({
          data: {
            orderId: order.id,
            productId: line.productId,
            productType: line.productType,
            cohortId: line.cohortId,
            sellerOrganizationId: line.sellerOrganizationId,
            title: line.title,
            priceId: line.priceId,
            unitAmountMinor: line.unitAmountMinor,
            quantity: 1,
            discountMinor: line.discountMinor,
            taxMinor: line.taxMinor,
            taxRateBps: pricing.gstRateBps,
            totalMinor: line.netMinor,
            commissionBps: line.sellerOrganizationId ? commissionBps : null,
            platformFeeMinor,
            sellerEarningsMinor,
            refundWindowDays: line.refundWindowDays,
            refundRuleVersion: REFUND_RULE_VERSION,
            mentorLevel: line.mentorLevel ?? null,
            projectVersionId: line.projectVersionId,
          },
        });
      }

      if (pricing.coupon) {
        await tx.couponRedemption.create({
          data: {
            couponId: pricing.coupon.id,
            orderId: order.id,
            userId: user.id,
            discountMinor: pricing.lines.reduce((s, l) => s + l.couponDiscountMinor, 0n),
          },
        });
      }
      return order;
    };

    if (free) {
      const { orderId } = await fulfillFreeOrder(user.id, async (tx) => {
        // Under the buyer's lock: what an earlier click or another tab did is visible now.
        if (cartId) {
          const doneOrderId = await completedFreeOrderId(tx, cartId, user.id, pricing.lines);
          if (doneOrderId) return { doneOrderId };
        }
        for (const line of pricing.lines) {
          const owning = await owningOrderId(tx, user.id, line);
          if (owning && freeItem) return { doneOrderId: owning };
          if (owning) throw new ActionError(alreadyBought(line));
        }
        const order = await placeOrder(tx);
        if (cartId) {
          // Another tab can have changed the cart since it was priced.
          const unchanged =
            (await lockActiveCart(tx, cartId)) &&
            sameCartLines(await tx.cartItem.findMany({ where: { cartId } }), pricing.lines);
          if (!unchanged) throw new ActionError(CART_CHANGED);
          const closed = await tx.cart.updateMany({
            where: { id: cartId, userId: user.id, status: "ACTIVE" },
            data: { status: "CONVERTED", convertedOrderId: order.id },
          });
          if (closed.count !== 1) {
            throw new ActionError(CART_CHANGED);
          }
        } else if (freeItem) {
          await tx.cartItem.deleteMany({
            where: {
              // The course itself is another line than a seat in one of its cohorts.
              ...("courseId" in freeItem
                ? { productId: freeItem.courseId, cohortId: null }
                : { cohortId: freeItem.cohortId }),
              cart: { userId: user.id, status: "ACTIVE" },
            },
          });
        }
        return { placedOrderId: order.id };
      });
      revalidatePath("/learn");
      revalidatePath("/cart");
      return { status: "enrolled" as const, orderId };
    }

    const { order, payment } = await db.$transaction(async (tx) => {
      // The buyer's lock comes first, then orders, coupons and cohorts.
      await lockBuyer(tx, user.id);
      // Buying what they already have would take money for nothing. Asked here, because an earlier order can be paid
      // while this one is made.
      for (const line of pricing.lines) {
        if (await owningOrderId(tx, user.id, line)) throw new ActionError(alreadyBought(line));
      }
      // Staff can have taken something off sale since the cart was priced.
      const onSale = await tx.product.count({
        where: { id: { in: pricing.lines.map((l) => l.productId) }, status: "PUBLISHED" },
      });
      if (onSale !== new Set(pricing.lines.map((l) => l.productId)).size) {
        throw new ActionError(CART_CHANGED);
      }
      const open = await openOrder(tx);
      if (open) return { order: open, payment: open.payments[0]! };
      if (payOrderId) throw new ActionError(ORDER_OUT_OF_DATE);
      for (const orderId of toRelease) await releaseUnpaidOrder(tx, orderId, user.id);
      const order = await placeOrder(tx);
      // The single Payment row for this checkout, created with the order so an
      // order can never exist without one. It gains its provider order ref
      // below and is the only way fulfilment finds this order again.
      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          provider: provider.kind,
          mode,
          amountMinor: pricing.totalMinor,
          currency: "INR",
          status: "CREATED",
        },
      });
      return { order, payment };
    });

    // Missing on a new order, and on one whose first call to the provider is still running or failed.
    let { providerOrderRef } = payment;
    if (!providerOrderRef) {
      const created = await provider.createCheckout({
        orderId: order.id,
        amountMinor: order.totalMinor,
        currency: order.currency,
        buyer,
        notes: { orderId: order.id, userId: user.id },
      });
      // Of two calls for one order the first reference stays, and both answers name it: the other is never shown, so
      // it can't be paid.
      await db.payment.updateMany({
        where: { id: payment.id, providerOrderRef: null },
        data: { providerOrderRef: created.providerOrderRef },
      });
      ({ providerOrderRef } = await db.payment.findUniqueOrThrow({
        where: { id: payment.id },
        select: { providerOrderRef: true },
      }));
      Sentry.logger.info("checkout created", { orderId: order.id, provider: provider.kind });
    }

    return {
      status: "payment" as const,
      orderId: order.id,
      checkout: provider.checkoutPayload({
        providerOrderRef: providerOrderRef!,
        amountMinor: order.totalMinor,
        currency: order.currency,
        buyer,
      }),
    };
  });

/** The free order this cart has already become, or null. It has to be the purchase asked for now. */
async function completedFreeOrderId(
  client: Pick<Prisma.TransactionClient, "cart">,
  cartId: string,
  userId: string,
  lines: CartPricing["lines"],
): Promise<string | null> {
  const cart = await client.cart.findFirst({
    where: { id: cartId, userId, status: "CONVERTED", convertedOrder: { totalMinor: 0n } },
    select: { convertedOrder: { select: { id: true, items: true } } },
  });
  const order = cart?.convertedOrder;
  return order && sameCartLines(order.items, lines) ? order.id : null;
}

type LineKey = Parameters<typeof cartLineKey>[0] & { projectVersionId?: string | null };

/** Whether an unpaid order sells exactly what the cart now holds, at the same line prices and versions. */
function sameLines(
  items: Array<LineKey & { totalMinor: bigint }>,
  lines: Array<LineKey & { netMinor: bigint }>,
) {
  const key = (l: LineKey, amount: bigint) =>
    `${cartLineKey(l)}:${amount}:${l.projectVersionId ?? ""}`;
  const ordered = items.map((i) => key(i, i.totalMinor)).sort();
  const wanted = lines.map((l) => key(l, l.netMinor)).sort();
  return ordered.length === wanted.length && ordered.every((k, i) => k === wanted[i]);
}

/**
 * Fast-path confirmation from the browser checkout callback, so the buyer
 * doesn't wait on webhook delivery. The webhook remains the source of truth.
 *
 * The input deliberately carries NO order id. The signature proves only that
 * (provider order, provider payment) is a genuine Razorpay pair — it says
 * nothing about which of OUR orders it pays for. So the order is resolved from
 * the Payment row holding that provider order ref, and the amount comes from
 * the provider's own record. A valid signature for a ₹99 order cannot be
 * replayed to unlock a ₹50,000 one.
 */
export const confirmCheckout = authActionClient
  .use(rateLimit("checkout-confirm"))
  .inputSchema(
    z.object({
      providerOrderRef: z.string().min(1),
      providerPaymentRef: z.string().min(1),
      signature: z.string().min(1),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const provider = getPaymentProvider();
    const mode = provider.mode();
    if (!mode) throw new ActionError("Payment verification failed.");
    const valid = provider.verifyCheckoutSignature({
      providerOrderRef: parsedInput.providerOrderRef,
      providerPaymentRef: parsedInput.providerPaymentRef,
      signature: parsedInput.signature,
    });
    if (!valid) throw new ActionError("Payment verification failed.");

    const providerOrder = await provider.fetchOrder(parsedInput.providerOrderRef);
    // Authorized but not yet captured: the webhook will fulfil when it is.
    if (providerOrder.status !== "paid") return { status: "pending" as const };
    // The signature proves the pair is genuine, not that this payment is the one
    // captured: an earlier attempt on the same order may have been authorised
    // and dropped. Only the captured payment is recorded (refunds go to it); any
    // other id waits for the capture's own webhook.
    const captured = await provider.findCapturedPayment(parsedInput.providerOrderRef);
    if (!captured || captured.providerPaymentRef !== parsedInput.providerPaymentRef) {
      return { status: "pending" as const };
    }

    let result;
    try {
      result = await fulfillCapturedPayment(
        {
          provider: provider.kind,
          mode,
          providerOrderRef: parsedInput.providerOrderRef,
          providerPaymentRef: captured.providerPaymentRef,
          paidAmountMinor: providerOrder.amountPaidMinor,
          currency: providerOrder.currency,
          method: captured.method,
        },
        { expectedUserId: ctx.session.user.id },
      );
    } catch (err) {
      if (err instanceof PaymentMismatchError || err instanceof PaymentModeMismatchError) {
        Sentry.captureException(err, { tags: { area: "checkout" }, extra: err.detail });
        throw new ActionError("Payment verification failed.");
      }
      throw err;
    }

    if (result.outcome === "unknown-order") throw new ActionError("Order not found.");
    if (result.outcome === "held-for-refund") {
      throw new ActionError(
        "We couldn't complete this order: you already had something in it, something in it was taken off sale or cancelled, or the checkout had expired and you had used its coupon on another order. We're returning the money for the whole order; you don't need to do anything.",
      );
    }
    if (result.outcome === "orphan") {
      throw new ActionError(
        "We received a payment we couldn't apply to this order. Support has been alerted and will sort it out.",
      );
    }

    Sentry.logger.info("checkout confirmed", { orderId: result.orderId });
    revalidatePath("/learn");
    revalidatePath("/cart");
    return { status: "confirmed" as const };
  });
