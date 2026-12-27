import "server-only";

import * as Sentry from "@sentry/nextjs";

import { chargeLine, issueInvoice } from "@/lib/commerce/invoices";
import { db } from "@/lib/db";
import { revokeCourseAccess } from "@/lib/learning/access-grants";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, platformChargeRecipe } from "@/lib/commerce/ledger-recipes";
import { getGstRateBps } from "@/lib/commerce/pricing";
import { planDisplayName } from "@/lib/marketing/plan-highlights";
import { toPaymentMethod } from "@/lib/payments";
import { cancelRazorpaySubscription } from "@/lib/payments/razorpay";
import { isUniqueViolationOn } from "@/lib/prisma-error";

import type { Prisma } from "@/generated/prisma/client";
import type { ProviderMode, SubscriptionStatus } from "@/generated/prisma/enums";

/**
 * Subscription lifecycle (Razorpay Subscriptions). Our Subscription row is the
 * entitlement source of truth; Razorpay events reconcile it.
 *
 * Load-bearing rule: when a subscription lapses, exactly its own access grants
 * end. A purchase, a licence or a programme that also opens a course keeps it open.
 */

type RazorpaySubscriptionEntity = {
  id?: string;
  status?: string;
  current_start?: number | null;
  current_end?: number | null;
  paid_count?: number | null;
};

type RazorpayWebhookPayload = {
  payload?: {
    subscription?: { entity?: RazorpaySubscriptionEntity };
    payment?: { entity?: { id?: string; method?: string; amount?: number } };
  };
};

const STATUS_MAP: Record<string, "ACTIVE" | "PAST_DUE" | "PAUSED" | "CANCELLED" | "EXPIRED"> = {
  active: "ACTIVE",
  halted: "PAST_DUE",
  paused: "PAUSED",
  cancelled: "CANCELLED",
  completed: "EXPIRED",
  expired: "EXPIRED",
};

/** `mode` is the provider account the event came from; a subscription of the other one is left alone. */
export async function handleRazorpaySubscriptionEvent(
  eventType: string,
  payload: RazorpayWebhookPayload,
  mode: ProviderMode,
): Promise<"mode-mismatch" | void> {
  const entity = payload.payload?.subscription?.entity;
  if (!entity?.id) return;

  const sub = await db.subscription.findFirst({
    where: { provider: "RAZORPAY", providerSubRef: entity.id },
    include: {
      user: { select: { name: true } },
      organization: { select: { displayName: true } },
      plan: { select: { product: { select: { title: true } } } },
    },
  });
  if (!sub) return;
  if (sub.mode !== mode) return "mode-mismatch";

  const period = {
    currentPeriodStart: entity.current_start ? new Date(entity.current_start * 1000) : undefined,
    currentPeriodEnd: entity.current_end ? new Date(entity.current_end * 1000) : undefined,
  };

  // Events arrive unordered. A `charged` or `activated` that lands after the
  // subscription ended must not bring it back — only a new subscription does.
  const revivable = {
    id: sub.id,
    status: { notIn: ["CANCELLED", "EXPIRED"] satisfies SubscriptionStatus[] },
  };

  if (eventType === "subscription.charged") {
    const paymentEntity = payload.payload?.payment?.entity;
    const activated = await moveToLiveStatus(sub, revivable, { status: "ACTIVE", ...period });
    if (activated === "duplicate") {
      await cancelDuplicateSubscription(sub, { trigger: eventType, providerPaymentRef: paymentEntity?.id });
    } else if (activated === 1) {
      Sentry.logger.info("subscription status change", {
        subscriptionId: sub.id,
        status: "ACTIVE",
      });
    } else {
      Sentry.captureMessage("charge received on an ended subscription — refund manually", {
        level: "error",
        tags: { area: "subscription" },
        extra: { subscriptionId: sub.id, providerPaymentRef: paymentEntity?.id },
      });
    }
    // The money is recorded whether or not access follows. Writing a zero would
    // falsify the ledger, so an event without an amount records nothing.
    if (paymentEntity?.id && paymentEntity.amount != null) {
      const amountMinor = BigInt(paymentEntity.amount);
      const paymentRef = paymentEntity.id;
      const gstRateBps = await getGstRateBps();
      await db
        .$transaction(async (tx) => {
          const payment = await tx.payment.create({
            data: {
              subscriptionId: sub.id,
              provider: "RAZORPAY",
              mode,
              providerPaymentRef: paymentRef,
              method: toPaymentMethod(paymentEntity.method),
              amountMinor,
              currency: "INR",
              status: "CAPTURED",
              capturedAt: new Date(),
            },
          });
          await postLedgerTransaction(tx, {
            kind: "SUBSCRIPTION_SALE",
            idempotencyKey: ledgerKeys.subscriptionSale(payment.id),
            lines: platformChargeRecipe({ amountMinor, gstRateBps }),
            paymentId: payment.id,
            subscriptionId: sub.id,
            memo: "Subscription charge",
          });
          await issueInvoice(tx, {
            target: { subscriptionId: sub.id },
            paymentId: payment.id,
            currency: "INR",
            buyer: {
              name: sub.user?.name ?? sub.organization?.displayName ?? "",
              address: null,
              gstin: sub.billingGstin,
              stateCode: sub.billingStateCode,
            },
            lines: [chargeLine(`${planDisplayName(sub.plan.product.title)} membership`, amountMinor, gstRateBps)],
          });
        })
        .catch((err) => {
          // A redelivery: the unique (provider, providerPaymentRef) already holds this charge.
          if (!isUniqueViolationOn(err, "providerPaymentRef")) throw err;
        });
    }
    if (activated === 1) await grantPeriodCredits(sub.id);
    return;
  }

  const mapped = STATUS_MAP[entity.status ?? ""];
  if (!mapped && eventType === "subscription.activated") {
    const activated = await moveToLiveStatus(sub, revivable, { status: "ACTIVE", ...period });
    if (activated === "duplicate") {
      await cancelDuplicateSubscription(sub, { trigger: eventType });
    } else if (activated === 1) {
      Sentry.logger.info("subscription status change", {
        subscriptionId: sub.id,
        status: "ACTIVE",
      });
      await grantPeriodCredits(sub.id);
    }
    return;
  }
  if (!mapped) return;

  const ending = mapped === "CANCELLED" || mapped === "EXPIRED";
  const data = {
    status: mapped,
    ...period,
    cancelledAt: mapped === "CANCELLED" ? new Date() : undefined,
    endedAt: mapped === "EXPIRED" || mapped === "CANCELLED" ? new Date() : undefined,
    pausedAt: mapped === "PAUSED" ? new Date() : undefined,
  };
  // Ending is always allowed; anything else only from a live subscription.
  const moved = ending
    ? (await db.subscription.updateMany({ where: { id: sub.id }, data })).count
    : await moveToLiveStatus(sub, revivable, data);
  if (moved === "duplicate") {
    await cancelDuplicateSubscription(sub, { trigger: eventType });
    return;
  }
  if (moved === 0) return;
  Sentry.logger.info("subscription status change", { subscriptionId: sub.id, status: mapped });

  if (mapped === "CANCELLED" || mapped === "EXPIRED" || mapped === "PAST_DUE") {
    // PAST_DUE keeps access until period end; hard lapse expires it.
    if (mapped !== "PAST_DUE") {
      await db.$transaction((tx) =>
        revokeCourseAccess(tx, { subscriptionId: sub.id }, "SUBSCRIPTION_ENDED"),
      );
    }
    if (sub.userId) {
      await db.notification
        .create({
          data: {
            userId: sub.userId,
            category: "BILLING",
            title:
              mapped === "PAST_DUE"
                ? "Payment failed — we'll retry"
                : "Your subscription has ended",
            body:
              mapped === "PAST_DUE"
                ? "Update your payment method to keep your membership benefits."
                : "Library access from your membership is paused. Your purchases are untouched.",
            actionUrl: "/billing",
          },
        })
        .catch((err) => Sentry.captureException(err));
    }
  }
}

const IST_OFFSET_MS = 330 * 60_000;

/**
 * Moves a subscription into a live status (ACTIVE, TRIALING, PAST_DUE, PAUSED).
 * A partial unique index allows one live subscription per user, so a second
 * mandate the same user authorised (two tabs, two INCOMPLETE rows) is refused
 * by the database: that is reported as "duplicate" for the caller to cancel.
 * Otherwise returns the compare-and-swap count.
 */
export async function moveToLiveStatus(
  sub: { id: string },
  where: Prisma.SubscriptionWhereInput,
  data: Prisma.SubscriptionUpdateManyMutationInput,
): Promise<number | "duplicate"> {
  try {
    const moved = await db.subscription.updateMany({ where: { ...where, id: sub.id }, data });
    return moved.count;
  } catch (err) {
    // A status move touches no other unique column, so a P2002 here is the
    // one-live-subscription index on user_id.
    if (isUniqueViolationOn(err, "userId")) return "duplicate";
    throw err;
  }
}

/**
 * The user already has a live subscription, so this one must not bill them
 * too: it is marked CANCELLED (compare-and-swap from INCOMPLETE, the only
 * status a refused activation can come from), then cancelled at Razorpay —
 * after the write and outside any transaction. Cancelling an already-cancelled
 * mandate is harmless, so a retry of the event is safe. Any charge already
 * taken on it needs a manual refund, which the alert says.
 */
export async function cancelDuplicateSubscription(
  sub: { id: string; userId: string | null; provider: string; providerSubRef: string | null },
  context: { trigger: string; providerPaymentRef?: string },
) {
  const now = new Date();
  await db.subscription.updateMany({
    where: { id: sub.id, status: "INCOMPLETE" },
    data: { status: "CANCELLED", cancelledAt: now, endedAt: now },
  });

  let providerCancelled = false;
  let providerError: string | undefined;
  if (sub.provider === "RAZORPAY" && sub.providerSubRef) {
    try {
      await cancelRazorpaySubscription(sub.providerSubRef, false);
      providerCancelled = true;
    } catch (err) {
      providerError = err instanceof Error ? err.message : String(err);
    }
  }
  Sentry.captureMessage("second live subscription refused — duplicate cancelled", {
    level: "error",
    tags: { area: "subscription" },
    extra: {
      subscriptionId: sub.id,
      userId: sub.userId,
      providerSubRef: sub.providerSubRef,
      providerPaymentRef: context.providerPaymentRef,
      trigger: context.trigger,
      providerCancelled,
      providerError,
      note: providerCancelled
        ? "refund any charge taken on this subscription"
        : "cancel it at Razorpay by hand and refund any charge",
    },
  });
}

/** First instant (UTC) of the IST calendar month or year containing `at`. */
export function creditPeriodStart(at: Date, period: "MONTH" | "YEAR"): Date {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  const month = period === "MONTH" ? ist.getUTCMonth() : 0;
  return new Date(Date.UTC(ist.getUTCFullYear(), month, 1) - IST_OFFSET_MS);
}

/** Grants per-period project credits from the plan's entitlements. */
export async function grantPeriodCredits(subscriptionId: string) {
  const sub = await db.subscription.findUnique({
    where: { id: subscriptionId },
    include: { plan: { include: { product: true } } },
  });
  if (!sub || !sub.currentPeriodStart) return;

  const { sprintCreditsPerMonth, flagshipCreditsPerYear } = sub.plan;
  const flagshipEnabled = await db.featureFlag.findUnique({
    where: { key: "career-flagship-credit" },
  });

  const grants = [
    {
      creditType: "SPRINT_PROJECT" as const,
      count: sprintCreditsPerMonth,
      period: "MONTH" as const,
    },
    ...(flagshipEnabled?.enabled
      ? [
          {
            creditType: "FLAGSHIP_PROJECT" as const,
            count: flagshipCreditsPerYear,
            period: "YEAR" as const,
          },
        ]
      : []),
  ];
  for (const grant of grants) {
    if (grant.count <= 0) continue;
    const periodStart = creditPeriodStart(sub.currentPeriodStart, grant.period);
    await db.subscriptionCredit.upsert({
      where: {
        subscriptionId_creditType_periodStart: {
          subscriptionId: sub.id,
          creditType: grant.creditType,
          periodStart,
        },
      },
      update: { grantedCount: grant.count },
      create: {
        subscriptionId: sub.id,
        creditType: grant.creditType,
        periodStart,
        grantedCount: grant.count,
      },
    });
  }
}
