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
import { cohortSeatBlocker } from "@/lib/commerce/cohort-seats";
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
  type CartPricing,
} from "@/lib/commerce/pricing";
import {
  couponCapReached,
  hasOpenCohortOrder,
  hasOpenCouponOrder,
  lockCohortSeats,
  lockCouponUsage,
  outdatedOpenOrders,
  releaseUnpaidOrder,
} from "@/lib/commerce/reservations";
import { liveGrantWhere } from "@/lib/learning/enrollment";
import { minusBps, applyBps } from "@/lib/money";
import { getPaymentProvider } from "@/lib/payments";
import { ActionError, authActionClient, rateLimit } from "@/lib/safe-action";
import { couponCodeSchema } from "@/lib/validation/coupon";
import { billingState, gstinSchema, gstStateCodeSchema } from "@/lib/validation/gst";

import type { Prisma } from "@/generated/prisma/client";

/** How long an unpaid order holds its cohort seats and coupon use. */
const ORDER_HOLD_MS = 30 * 60_000;
/** An unpaid order with less time than this left is not handed back to the buyer. */
const REUSE_MIN_LEFT_MS = 5 * 60_000;

/**
 * Creates an Order (full snapshot) from the active cart, or from one free course or
 * cohort (`freeItem`), at the prices in the database. With something to pay it stays
 * pending and the answer is the provider checkout payload for the browser (Razorpay
 * modal). With nothing to pay it is completed at once and no provider is called.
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
    const { freeItem } = parsedInput;
    const quoteFor = { userId: ctx.session.user.id, couponCode: parsedInput.couponCode };

    let cartId: string | null = null;
    let pricing: CartPricing;
    if (freeItem) {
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
      throw new ActionError("Payments aren't configured yet (set Razorpay test keys in .env).");
    }
    const notReady = free ? null : await livePaymentProblem(mode);
    if (notReady) throw new ActionError(notReady);

    // Buying what they already own would take money for nothing — refuse before taking it. A
    // refunded purchase no longer opens the course, so it can be bought again. A free order asks this
    // under the buyer's lock instead, below.
    for (const line of free ? [] : pricing.lines) {
      if (await owningOrderId(db, ctx.session.user.id, line)) {
        throw new ActionError(`You already own ${line.title}. Remove it from your cart.`);
      }
    }

    const user = await db.user.findUniqueOrThrow({ where: { id: ctx.session.user.id } });

    // Paying again after closing the payment window returns to the same order: a second one would be
    // refused, because the first still holds the coupon or the seat.
    const holdsSomething =
      pricing.coupon !== null || pricing.lines.some((l) => l.itemType === "COHORT_SEAT");
    const reusable = holdsSomething && !free
      ? await db.order.findFirst({
          where: {
            userId: user.id,
            status: "PENDING_PAYMENT",
            expiresAt: { gt: new Date(Date.now() + REUSE_MIN_LEFT_MS) },
            couponId: pricing.coupon?.id ?? null,
            totalMinor: pricing.totalMinor,
            // Tax is inside the total, so the total alone would hide a change of the GST setting.
            taxMinor: pricing.taxMinor,
            payments: { some: { status: "CREATED", mode, providerOrderRef: { not: null } } },
          },
          orderBy: { createdAt: "desc" },
          include: { items: true, payments: { where: { status: "CREATED", mode } } },
        })
      : null;
    if (reusable?.payments[0]?.providerOrderRef && sameLines(reusable.items, pricing.lines)) {
      return {
        status: "payment" as const,
        orderId: reusable.id,
        checkout: provider.checkoutPayload({
          providerOrderRef: reusable.payments[0].providerOrderRef,
          amountMinor: reusable.totalMinor,
          currency: reusable.currency,
          buyer: { email: user.email, name: user.name, phone: user.phone },
        }),
      };
    }

    // An open order of an older project version, or of something taken off sale, would keep the coupon or the seat for up to 30 minutes. It is
    // released with the new order, unless the buyer has started to pay it or the provider does not say.
    const toRelease: string[] = [];
    if (holdsSomething && !free) {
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
      if (pricing.coupon) {
        const reached = couponCapReached(await lockCouponUsage(tx, pricing.coupon.id, user.id));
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
        .flatMap((l) => (l.itemType === "COHORT_SEAT" && l.cohortId ? [l.cohortId] : []))
        .sort();
      for (const cohortId of cohortIds) {
        const cohort = await lockCohortSeats(tx, cohortId, user.id);
        if (!cohort) throw new ActionError("That cohort is no longer available.");
        const blocked = cohortSeatBlocker(cohort);
        if (blocked === "not-open") {
          throw new ActionError(`Enrolment for ${cohort.name} isn't open.`);
        }
        if (blocked === "closed") {
          throw new ActionError(`Enrolment for ${cohort.name} has closed.`);
        }
        if (blocked === "full") {
          throw new ActionError(`${cohort.name} is full (${cohort.capacity} seats).`);
        }
        if (cohort.capacity != null && (await hasOpenCohortOrder(tx, cohortId, user.id))) {
          throw new ActionError(
            `You have another unpaid checkout holding a seat in ${cohort.name}. Finish that one, or try again in 30 minutes.`,
          );
        }
      }

      const order = await tx.order.create({
        data: {
          userId: user.id,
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
            itemType: line.itemType,
            // Exactly one target (`order_item_exactly_one_target`). A cohort
            // line also knows its course, but writing both violates the
            // constraint and fails the whole checkout.
            courseId: line.itemType === "COURSE" ? line.courseId : undefined,
            cohortId: line.itemType === "COHORT_SEAT" ? line.cohortId : undefined,
            projectId: line.itemType === "PROJECT" ? line.projectId : undefined,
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
          if (owning) {
            throw new ActionError(`You already own ${line.title}. Remove it from your cart.`);
          }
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
            where: { ...freeItem, cart: { userId: user.id, status: "ACTIVE" } },
          });
        }
        return { placedOrderId: order.id };
      });
      revalidatePath("/learn");
      revalidatePath("/cart");
      return { status: "enrolled" as const, orderId };
    }

    const { order, paymentId } = await db.$transaction(async (tx) => {
      // Orders come before coupons and cohorts in the lock order.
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
      return { order, paymentId: payment.id };
    });

    const checkout = await provider.createCheckout({
      orderId: order.id,
      amountMinor: pricing.totalMinor,
      currency: "INR",
      buyer: { email: user.email, name: user.name, phone: user.phone },
      notes: { orderId: order.id, userId: user.id },
    });

    await db.payment.update({
      where: { id: paymentId },
      data: { providerOrderRef: checkout.providerOrderRef },
    });

    Sentry.logger.info("checkout created", { orderId: order.id, provider: provider.kind });

    return { status: "payment" as const, orderId: order.id, checkout: checkout.clientPayload };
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

/** The order through which this person already holds a line's course or cohort seat, or null. */
async function owningOrderId(
  client: Pick<Prisma.TransactionClient, "enrollmentGrant">,
  userId: string,
  line: { itemType: string; courseId?: string; cohortId?: string },
): Promise<string | null> {
  if (!line.courseId || line.itemType === "PROJECT") return null;
  const grant = await client.enrollmentGrant.findFirst({
    where: {
      source: "PURCHASE",
      ...liveGrantWhere(),
      enrollment: {
        userId,
        courseId: line.courseId,
        cohortId: line.itemType === "COHORT_SEAT" ? (line.cohortId ?? null) : null,
      },
    },
    select: { orderItem: { select: { orderId: true } } },
  });
  return grant?.orderItem?.orderId ?? null;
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
        "We couldn't complete this order: something in it was taken off sale, or the checkout had expired and you had used its coupon on another order. We're returning the money; you don't need to do anything.",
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
