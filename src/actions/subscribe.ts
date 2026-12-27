"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { env } from "@/env";
import { livePaymentProblem } from "@/lib/company";
import { db } from "@/lib/db";
import {
  cancelDuplicateSubscription,
  grantPeriodCredits,
  moveToLiveStatus,
} from "@/lib/commerce/subscriptions";
import { razorpayPlanFor } from "@/lib/commerce/plan-refs";
import { planDisplayName } from "@/lib/marketing/plan-highlights";
import { paymentsOff } from "@/lib/commerce/payments-off";
import {
  cancelRazorpaySubscription,
  createRazorpaySubscription,
  fetchRazorpaySubscription,
  razorpayMode,
  razorpayProvider,
  verifyRazorpaySubscriptionSignature,
} from "@/lib/payments/razorpay";
import { ActionError, authActionClient, rateLimit } from "@/lib/safe-action";
import { billingState, gstinSchema, gstStateCodeSchema } from "@/lib/validation/gst";

/** How long a just-started subscription checkout blocks starting another. */
const PENDING_CHECKOUT_MS = 60_000;

/**
 * Starts a Razorpay Subscriptions mandate for a learner tier, on the Razorpay plan that charges
 * today's price (`razorpayPlanFor`).
 */
export const subscribeToPlan = authActionClient
  .use(rateLimit("subscribe"))
  .inputSchema(
    z.object({
      planCode: z.string().min(1),
      interval: z.enum(["MONTHLY", "ANNUAL"]),
      /** The buyer's state is the GST place of supply. A tax invoice needs it; a plain one does not. */
      billingStateCode: gstStateCodeSchema.optional(),
      billingGstin: gstinSchema.optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    if (!razorpayProvider.isConfigured()) {
      throw new ActionError(paymentsOff("the Razorpay key id or secret is unset or unrecognised"));
    }
    // The code of a plan is the slug of its product, unique among plans.
    const plan = await db.subscriptionPlan.findFirst({
      where: { product: { type: "PLAN", slug: parsedInput.planCode, status: "PUBLISHED" } },
      include: { product: { select: { title: true, slug: true } } },
    });
    if (plan?.audience !== "LEARNER") {
      throw new ActionError("Plan not found.");
    }
    if (plan.product.slug === "FREE") throw new ActionError("The Free tier needs no subscription.");

    if (plan.product.slug === "CAREER") {
      const flag = await db.featureFlag.findUnique({ where: { key: "career-tier" } });
      if (flag && !flag.enabled) {
        throw new ActionError("The Career tier isn't open yet — join the waitlist.");
      }
    }

    const existing = await db.subscription.findFirst({
      where: {
        userId: ctx.session.user.id,
        OR: [
          { status: { in: ["ACTIVE", "TRIALING", "PAST_DUE", "PAUSED"] } },
          // A checkout started moments ago (another tab) may still be authorised.
          { status: "INCOMPLETE", createdAt: { gt: new Date(Date.now() - PENDING_CHECKOUT_MS) } },
        ],
      },
    });
    if (existing?.status === "INCOMPLETE") {
      throw new ActionError(
        "A membership checkout is already in progress. Finish it, or try again in a few minutes.",
      );
    }
    if (existing) {
      throw new ActionError("You already have an active membership — manage it from Billing.");
    }

    const price = await db.price.findFirst({
      where: {
        productId: plan.id,
        currency: "INR",
        region: null,
        interval: parsedInput.interval,
        active: true,
      },
    });
    if (!price) throw new ActionError("No price configured for that interval.");

    const mode = razorpayMode(env.RAZORPAY_KEY_ID);
    if (!mode) throw new ActionError(paymentsOff("the Razorpay key id is unrecognised"));
    const notReady = await livePaymentProblem(mode);
    if (notReady) throw new ActionError(notReady);
    const razorpayPlanId = await razorpayPlanFor({
      planId: plan.id,
      planName: planDisplayName(plan.product.title),
      mode,
      interval: parsedInput.interval,
      amountMinor: price.amountMinor,
    });

    const created = await createRazorpaySubscription({
      razorpayPlanId,
      interval: parsedInput.interval,
      notes: { userId: ctx.session.user.id, planCode: plan.product.slug },
    });

    const subscription = await db.subscription.create({
      data: {
        userId: ctx.session.user.id,
        planId: plan.id,
        provider: "RAZORPAY",
        mode,
        providerSubRef: created.providerSubRef,
        status: "INCOMPLETE",
        interval: parsedInput.interval,
        billingStateCode: billingState({
          gstin: parsedInput.billingGstin,
          stateCode: parsedInput.billingStateCode,
        }),
        billingGstin: parsedInput.billingGstin,
      },
    });

    return { subscriptionId: subscription.id, checkout: created.clientPayload };
  });

/**
 * Browser callback after the mandate is authorized — fast path before webhook.
 *
 * As with checkout, the row is found from the signed provider reference, never
 * from a caller-supplied id: the signature covers (payment, subscription) at
 * Razorpay and says nothing about which of our rows to activate. The move is a
 * compare-and-swap from INCOMPLETE, so a captured signature cannot be replayed
 * to revive a cancelled subscription.
 */
export const confirmSubscription = authActionClient
  .use(rateLimit("subscribe-confirm"))
  .inputSchema(
    z.object({
      providerPaymentRef: z.string().min(1),
      providerSubRef: z.string().min(1),
      signature: z.string().min(1),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const valid = verifyRazorpaySubscriptionSignature({
      providerPaymentRef: parsedInput.providerPaymentRef,
      providerSubRef: parsedInput.providerSubRef,
      signature: parsedInput.signature,
    });
    if (!valid) throw new ActionError("Subscription verification failed.");

    const mode = razorpayMode(env.RAZORPAY_KEY_ID);
    if (!mode) throw new ActionError("Subscription verification failed.");
    const sub = await db.subscription.findFirst({
      where: {
        provider: "RAZORPAY",
        // A mandate made with the other provider account's keys is not ours to activate here.
        mode,
        providerSubRef: parsedInput.providerSubRef,
        userId: ctx.session.user.id,
      },
    });
    if (!sub) throw new ActionError("Subscription not found.");

    // The paid-for period is Razorpay's to state, not ours to compute. `authenticated` means only that
    // the mandate was authorised: nothing is charged yet, so nothing opens until it is `active` or the
    // `subscription.charged` webhook arrives.
    const remote = await fetchRazorpaySubscription(parsedInput.providerSubRef);
    const { currentPeriodStart, currentPeriodEnd } = remote;
    if (remote.status !== "active" || !currentPeriodStart || !currentPeriodEnd) {
      return { status: "pending" as const };
    }

    const activated = await moveToLiveStatus(
      sub,
      { status: "INCOMPLETE" },
      { status: "ACTIVE", currentPeriodStart, currentPeriodEnd },
    );
    if (activated === "duplicate") {
      // Another tab's mandate went live first; this one must not bill twice.
      await cancelDuplicateSubscription(sub, {
        trigger: "confirmSubscription",
        providerPaymentRef: parsedInput.providerPaymentRef,
      });
      throw new ActionError(
        "You already have an active membership. We've cancelled this duplicate; any charge on it will be refunded.",
      );
    }
    // Already activated by the webhook is success; anything else is not ours to revive.
    if (activated === 1) await grantPeriodCredits(sub.id);
    else if (sub.status !== "ACTIVE") throw new ActionError("Subscription not found.");

    revalidatePath("/billing");
    revalidatePath("/pricing");
    return { status: "confirmed" as const };
  });

export const cancelMySubscription = authActionClient
  .inputSchema(z.object({ subscriptionId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    const sub = await db.subscription.findUnique({
      where: { id: parsedInput.subscriptionId },
    });
    if (!sub || sub.userId !== ctx.session.user.id) {
      throw new ActionError("Subscription not found.");
    }
    if (sub.provider === "RAZORPAY" && sub.providerSubRef) {
      if (sub.mode !== razorpayMode(env.RAZORPAY_KEY_ID)) {
        throw new ActionError("This membership can't be cancelled here. Please contact support.");
      }
      await cancelRazorpaySubscription(sub.providerSubRef, true);
    }
    await db.subscription.updateMany({
      where: { id: sub.id, userId: ctx.session.user.id },
      data: { cancelAtPeriodEnd: true, cancelledAt: new Date() },
    });
    revalidatePath("/billing");
    return { ok: true };
  });
