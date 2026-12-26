"use server";

import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getOrCreateActiveCart } from "@/lib/commerce/cart";
import { cohortSeatBlocker } from "@/lib/commerce/cohort-seats";
import { db } from "@/lib/db";
import { fulfillCapturedPayment, PaymentMismatchError } from "@/lib/commerce/fulfillment";
import { resolveCartPricing } from "@/lib/commerce/pricing";
import { minusBps, applyBps } from "@/lib/money";
import { getPaymentProvider } from "@/lib/payments";
import { ActionError, authActionClient, rateLimit } from "@/lib/safe-action";

/**
 * Creates a pending Order (full snapshot) from the active cart and returns the
 * provider checkout payload for the browser (Razorpay modal).
 */
export const createCheckout = authActionClient
  .use(rateLimit("checkout"))
  .inputSchema(
    z.object({
      couponCode: z.string().max(40).optional(),
      billingName: z.string().max(120).optional(),
      billingPhone: z.string().max(20).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const provider = getPaymentProvider();
    if (!provider.isConfigured()) {
      throw new ActionError("Payments aren't configured yet (set Razorpay test keys in .env).");
    }

    const cart = await getOrCreateActiveCart();
    const pricing = await resolveCartPricing(cart.id, {
      userId: ctx.session.user.id,
      couponCode: parsedInput.couponCode,
    });
    if (pricing.lines.length === 0) throw new ActionError("Your cart is empty.");
    if (pricing.totalMinor <= 0n) throw new ActionError("Total must be greater than zero.");

    // Cohort seats are finite. Check BEFORE creating the payment order — the
    // fulfillment path runs after money has moved, so refusing there would
    // strand a paid learner. (Program seats already gate this way.)
    for (const line of pricing.lines) {
      if (line.itemType !== "COHORT_SEAT" || !line.cohortId) continue;
      const cohort = await db.cohort.findUnique({
        where: { id: line.cohortId },
        include: { _count: { select: { enrollments: true } } },
      });
      if (!cohort) throw new ActionError("That cohort is no longer available.");
      const blocked = cohortSeatBlocker({
        status: cohort.status,
        capacity: cohort.capacity,
        taken: cohort._count.enrollments,
        enrollmentClosesAt: cohort.enrollmentClosesAt,
      });
      if (blocked === "not-open") {
        throw new ActionError(`Enrolment for ${cohort.name} isn't open.`);
      }
      if (blocked === "closed") {
        throw new ActionError(`Enrolment for ${cohort.name} has closed.`);
      }
      if (blocked === "full") {
        throw new ActionError(`${cohort.name} is full (${cohort.capacity} seats).`);
      }
    }

    // Buying a course twice would repoint the enrollment at the new order item
    // and orphan the first purchase's refund trail — refuse before taking money.
    for (const line of pricing.lines) {
      if (!line.courseId || line.itemType === "PROJECT") continue;
      const owned = await db.enrollment.findFirst({
        where: {
          userId: ctx.session.user.id,
          courseId: line.courseId,
          cohortId: line.itemType === "COHORT_SEAT" ? (line.cohortId ?? null) : null,
          status: "ACTIVE",
          source: "PURCHASE",
        },
        select: { id: true },
      });
      if (owned) throw new ActionError(`You already own ${line.title}. Remove it from your cart.`);
    }

    const user = await db.user.findUniqueOrThrow({ where: { id: ctx.session.user.id } });

    const { order, paymentId } = await db.$transaction(async (tx) => {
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
          placedAt: new Date(),
          expiresAt: new Date(Date.now() + 30 * 60 * 1000),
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
            titleSnapshot: line.title,
            priceId: line.priceId,
            unitAmountMinor: line.unitAmountMinor,
            quantity: 1,
            discountMinor: line.discountMinor,
            taxMinor: line.taxMinor,
            taxRateBps: pricing.gstRateBps,
            totalMinor: line.netMinor,
            commissionBpsSnapshot: line.sellerOrganizationId ? commissionBps : null,
            platformFeeMinor,
            sellerEarningsMinor,
            refundWindowDays: line.refundWindowDays,
            mentorLevel: line.mentorLevel ?? null,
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
      // The single Payment row for this checkout, created with the order so an
      // order can never exist without one. It gains its provider order ref
      // below and is the only way fulfilment finds this order again.
      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          provider: provider.kind,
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

    return { orderId: order.id, checkout: checkout.clientPayload };
  });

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
          providerOrderRef: parsedInput.providerOrderRef,
          providerPaymentRef: captured.providerPaymentRef,
          paidAmountMinor: providerOrder.amountPaidMinor,
          currency: providerOrder.currency,
          method: captured.method,
        },
        { expectedUserId: ctx.session.user.id },
      );
    } catch (err) {
      if (err instanceof PaymentMismatchError) {
        Sentry.captureException(err, { tags: { area: "checkout" }, extra: err.detail });
        throw new ActionError("Payment verification failed.");
      }
      throw err;
    }

    if (result.outcome === "unknown-order") throw new ActionError("Order not found.");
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
