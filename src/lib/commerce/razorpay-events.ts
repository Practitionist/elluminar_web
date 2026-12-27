import "server-only";

import * as Sentry from "@sentry/nextjs";

import { lockPayment } from "@/lib/commerce/dispute-hold";
import { recordDisputeEvent } from "@/lib/commerce/disputes";
import { isExhausted, MAX_EVENT_ATTEMPTS, PERMANENT_PREFIX, retryDueWhere } from "@/lib/commerce/event-retry";
import {
  fulfillCapturedPayment,
  PaymentMismatchError,
  PaymentModeMismatchError,
} from "@/lib/commerce/fulfillment";
import { voidCreditNote } from "@/lib/commerce/invoices";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, saleRecipe, splitSale } from "@/lib/commerce/ledger-recipes";
import {
  adoptSentRefund,
  announceFailedRefund,
  failRefund,
  finalizeRefund,
} from "@/lib/commerce/refunds";
import { restateOrder } from "@/lib/commerce/sale-reversal";
import { handleRazorpaySubscriptionEvent } from "@/lib/commerce/subscriptions";
import { reissueCourseCredentialAfterRepurchase } from "@/lib/credentials/issue";
import { db } from "@/lib/db";
import { restorePurchaseAccess } from "@/lib/learning/access-grants";
import { getPaymentProvider, toPaymentMethod } from "@/lib/payments";
import {
  captureExceptionThrottled,
  captureMessageThrottled,
} from "@/lib/observability/throttled-capture";
import {
  parseRazorpayEvent,
  type RazorpayEventPayload,
} from "@/lib/payments/razorpay-event-schema";

import type { Prisma, WebhookEvent } from "@/generated/prisma/client";
import type { ProviderMode } from "@/generated/prisma/enums";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/**
 * Razorpay event processing, shared by the webhook route (first delivery and
 * Razorpay's own retries) and the sweeper (events that outlived those retries).
 * Every branch is idempotent — delivery is at-least-once and unordered.
 */

export type { RazorpayEventPayload };

/**
 * A failure that no retry can fix (the provider's facts contradict ours).
 * The route answers 2xx for these: Razorpay disables a webhook whose
 * deliveries keep failing for 24h, and one bad event must not cost us all the
 * good ones. The event is kept as FAILED and alerted on instead.
 */
export class PermanentEventError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PermanentEventError";
  }
}

/** A skip carries its reason, which is kept on the WebhookEvent row. */
export type EventResult = { status: "processed" } | { status: "skipped"; reason: string };

const processed: EventResult = { status: "processed" };
const skipped = (reason: string): EventResult => ({ status: "skipped", reason });

/** `mode` is the provider account the event was signed by; rows of the other account are never touched. */
export async function processRazorpayEvent(
  payload: RazorpayEventPayload,
  mode: ProviderMode,
): Promise<EventResult> {
  const eventType = payload.event;

  if (eventType === "order.paid" || eventType === "payment.captured") {
    const payment = payload.payload?.payment?.entity;
    const order = payload.payload?.order?.entity;
    // The provider's order id is the only key. `notes` are ours, set at order
    // creation, but they are not what the signature on the checkout binds, and
    // nothing guarantees they are echoed on every payment entity.
    const providerOrderRef = order?.id ?? payment?.order_id;
    const paidAmount = order?.amount_paid ?? payment?.amount;
    const currency = order?.currency ?? payment?.currency;
    if (!payment?.id || !providerOrderRef || paidAmount == null || !currency) {
      return skipped("capture event without a payment id, order id, amount or currency");
    }

    try {
      const result = await fulfillCapturedPayment({
        provider: "RAZORPAY",
        mode,
        providerOrderRef,
        providerPaymentRef: payment.id,
        paidAmountMinor: BigInt(paidAmount),
        currency,
        method: toPaymentMethod(payment.method),
      });
      // Not one of our checkouts (subscription charges arrive here too).
      return result.outcome === "unknown-order"
        ? skipped("no checkout of ours for this provider order")
        : processed;
    } catch (err) {
      if (err instanceof PaymentMismatchError) {
        throw new PermanentEventError(
          `captured amount does not match order ${err.detail.orderId}: paid ${err.detail.paidAmountMinor} ${err.detail.currency}, expected ${err.detail.expectedAmountMinor} ${err.detail.expectedCurrency}`,
          { cause: err },
        );
      }
      if (err instanceof PaymentModeMismatchError) {
        throw new PermanentEventError(`${err.message} (order ${err.detail.orderId})`, { cause: err });
      }
      throw err;
    }
  }

  // `payment.failed` only notes the reason, for support. No status moves: the buyer can retry on
  // the same provider order, and a later capture must still find it payable.
  if (eventType === "payment.failed") {
    const entity = payload.payload?.payment?.entity;
    if (!entity?.order_id || !(entity.error_code || entity.error_description)) {
      return skipped("payment.failed changes nothing");
    }
    const { count } = await db.payment.updateMany({
      where: { provider: "RAZORPAY", mode, providerOrderRef: entity.order_id, status: "CREATED" },
      data: {
        failureCode: entity.error_code?.slice(0, 100) ?? null,
        failureMessage: entity.error_description?.slice(0, 500) ?? null,
      },
    });
    return count === 1 ? processed : skipped("payment.failed changes nothing");
  }

  if (eventType === "refund.processed" || eventType === "refund.failed") {
    const entity = payload.payload?.refund?.entity;
    if (!entity?.id) return skipped("refund event without a refund id");
    const noted = Array.isArray(entity.notes) ? undefined : entity.notes?.refundId;
    return handleRefundEvent(eventType, {
      id: entity.id,
      paymentRef: entity.payment_id,
      refundId: typeof noted === "string" ? noted : undefined,
      mode,
    });
  }

  if (eventType.startsWith("payment.dispute.")) {
    const recorded = await recordDisputeEvent(payload, mode);
    // Kept as FAILED and reported: a dispute that cannot be read is still money at risk.
    if (!recorded.ok) throw new PermanentEventError(recorded.reason);
    return processed;
  }

  if (eventType.startsWith("subscription.")) {
    const handled = await handleRazorpaySubscriptionEvent(eventType, payload, mode);
    return handled === "mode-mismatch"
      ? skipped("the subscription belongs to the other provider mode (test or live)")
      : processed;
  }

  return skipped(`event type ${eventType} is not handled`);
}

async function handleRefundEvent(
  eventType: "refund.processed" | "refund.failed",
  entity: { id: string; paymentRef?: string; refundId?: string; mode: ProviderMode },
): Promise<EventResult> {
  // Match by providerRefundRef, falling back to the refund id we send in notes
  // (covers a crash before providerRefundRef was persisted).
  // The reference comes first: the id in the notes can be of a failed row that another one replaced.
  const include = { payment: { select: { providerPaymentRef: true, mode: true } } };
  const refund =
    (await db.refund.findUnique({ where: { providerRefundRef: entity.id }, include })) ??
    (entity.refundId
      ? await db.refund.findUnique({ where: { id: entity.refundId }, include })
      : null);
  // `notes` is free text on their side; the refund must also be for the
  // payment we hold, or an event for one payment could settle another's refund.
  const samePayment =
    refund?.payment.mode === entity.mode &&
    (!entity.paymentRef || refund.payment.providerPaymentRef === entity.paymentRef);
  if (!refund || !samePayment) {
    // Dashboard-initiated refunds have no row of ours — kept on the
    // WebhookEvent and flagged for manual reconciliation.
    Sentry.captureMessage("razorpay refund event with no matching Refund row", {
      level: "warning",
      tags: { webhook: "razorpay", eventType },
      extra: { providerRefundRef: entity.id, paymentId: entity.paymentRef },
    });
    return skipped("no refund of ours matches this event");
  }

  if (eventType === "refund.processed" && refund.status === "FAILED") {
    // We gave up on it, and the money went out after all. Its status today is asked, because an event can come
    // late, after the refund failed for good.
    const now = await getPaymentProvider().findRefund({
      providerPaymentRef: refund.payment.providerPaymentRef!,
      refundId: refund.id,
    });
    if (now?.status === "failed") return skipped("the refund failed after this event");
    await adoptSentRefund(refund.id, entity.id);
    return processed;
  }

  if (eventType === "refund.processed") {
    // Normally the approval action already finalised. If it crashed after the
    // provider call, this is what revokes access and reverses the ledger.
    await finalizeRefund(refund.id, { providerRefundRef: entity.id });
    return processed;
  }

  // refund.failed
  if (refund.status === "PROCESSING") {
    // Never finalised, so nothing was revoked or reversed — only the status moves.
    await failRefund(refund.id, "The bank could not take the refund.", {
      providerRefundRef: entity.id,
    });
    return processed;
  }
  if (refund.status !== "PROCESSED") return skipped(`refund is ${refund.status}`);

  // Settlement failed after the refund was finalised: restore access and re-post what it took back of the
  // sale in the same transaction that marks the refund FAILED, so the ledger matches what the learner holds
  // and a later refund of the same item cannot reverse the sale twice. The credit note is voided with it.
  const item = refund.orderItemId
    ? await db.orderItem.findUnique({
        where: { id: refund.orderItemId },
        select: {
          id: true,
          orderId: true,
          totalMinor: true,
          taxMinor: true,
          sellerOrganizationId: true,
          sellerEarningsMinor: true,
        },
      })
    : null;
  let restoredEnrollmentId: string | null = null;
  const restored = await db.$transaction(async (tx) => {
    // A lost dispute reverses what is left of the payment, so the two take turns.
    await lockPayment(tx, { id: refund.paymentId });
    const failed = await tx.refund.updateMany({
      where: { id: refund.id, status: "PROCESSED" },
      data: {
        status: "FAILED",
        providerRefundRef: entity.id,
        failureReason: "The bank could not take the refund.",
      },
    });
    if (failed.count === 0) return false;
    await announceFailedRefund(tx, refund.id);
    await voidCreditNote(tx, refund.id);
    if (!item) return true;
    const reversal = await tx.ledgerTransaction.findUnique({
      where: { idempotencyKey: ledgerKeys.refund(refund.id) },
      select: { id: true },
    });
    if (reversal) {
      await postLedgerTransaction(tx, {
        kind: "ADJUSTMENT",
        idempotencyKey: ledgerKeys.refundFailed(refund.id),
        lines: saleRecipe(splitSale(item, refund.amountMinor).returned),
        memo: "Refund failed after finalisation: sale re-posted",
        orderItemId: item.id,
        refundId: refund.id,
      });
    }
    // The bank took the half that this refund left with us, so there is nothing to give access for. Only
    // the half that never arrived is owed.
    const lostToBank = await tx.ledgerTransaction.count({
      where: { orderItemId: item.id, kind: "CHARGEBACK" },
    });
    if (lostToBank > 0) return true;
    await tx.orderItem.updateMany({
      where: { id: item.id, fulfillmentStatus: "REFUNDED" },
      data: { fulfillmentStatus: "FULFILLED" },
    });
    restoredEnrollmentId = await restorePurchaseAccess(tx, item.id);
    // A run that never had a mentor waits for one again. A started one comes back without a mentor,
    // because the refund ended the assignment, so staff see it as a vacancy.
    const refundedRun = { orderItemId: item.id, status: "REFUNDED" as const };
    const waiting = await tx.projectRun.updateMany({
      where: { ...refundedRun, startedAt: null },
      data: { status: "PENDING_KICKOFF" },
    });
    if (waiting.count === 0) {
      await tx.projectRun.updateMany({
        where: { ...refundedRun, startedAt: { not: null } },
        data: { status: "IN_PROGRESS" },
      });
    }
    await restateOrder(tx, item.orderId);
    return true;
  });
  if (restored && restoredEnrollmentId) {
    await reissueCourseCredentialAfterRepurchase(restoredEnrollmentId);
  }
  if (restored) {
    Sentry.captureMessage(
      "razorpay refund failed after it was finalised — the sale is restored and its credit note voided; the customer still has to be paid",
      {
        level: "error",
        tags: { webhook: "razorpay", eventType },
        extra: {
          refundId: refund.id,
          orderItemId: refund.orderItemId,
          providerRefundRef: entity.id,
        },
      },
    );
  }
  return processed;
}

/**
 * Sweeper: events whose processing failed and that Razorpay has stopped (or
 * may have stopped) retrying, plus events stuck in PROCESSING because the
 * function died mid-flight. Permanent failures are left alone, and so are
 * events that have used up their attempts (`src/lib/commerce/event-retry.ts`).
 */
export async function retryFailedRazorpayEvents(now = new Date(), until: Until = Infinity) {
  // Each deployment retries the events of its own provider account.
  const mode = getPaymentProvider().mode();
  if (!mode) return { recovered: 0, stillFailing: 0 };
  const candidates = await db.webhookEvent.findMany({
    where: {
      provider: "RAZORPAY",
      mode,
      signatureValid: true,
      AND: [
        {
          OR: [
            { status: "PROCESSING" },
            // A null error is matched by name: in SQL, `NOT (error LIKE …)` is unknown for it.
            { status: "FAILED", error: null },
            { status: "FAILED", NOT: { error: { startsWith: PERMANENT_PREFIX } } },
          ],
        },
        retryDueWhere(now),
      ],
    },
    orderBy: { receivedAt: "asc" },
    take: 20,
  });

  const tally = { recovered: 0, stillFailing: 0 };
  for (const event of candidates) {
    if (timeIsUp(until)) break;
    const outcome = await rerunStoredEvent(event, mode);
    if (outcome === "recovered") tally.recovered += 1;
    else if (outcome === "still-failing") tally.stillFailing += 1;
  }
  return tally;
}

/**
 * Processes a stored event once more, from its text. The claim is a compare-and-swap on the attempt count: a redelivery,
 * the sweeper or a member of staff that got there first changes it, and this run steps aside. The increment is also what
 * makes the attempt limit real. `inClaim` writes with the claim.
 */
export async function rerunStoredEvent(
  event: Pick<WebhookEvent, "id" | "status" | "attempts" | "rawBody">,
  mode: ProviderMode,
  inClaim?: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<"taken" | "skipped" | "recovered" | "still-failing"> {
  const claimed = await db.$transaction(async (tx) => {
    const { count } = await tx.webhookEvent.updateMany({
      where: { id: event.id, status: event.status, attempts: event.attempts },
      data: { status: "PROCESSING", attempts: { increment: 1 }, lastAttemptedAt: new Date() },
    });
    if (count === 1) await inClaim?.(tx);
    return count === 1;
  });
  if (!claimed) return "taken";

  // The stored body is the signed bytes; it is parsed and validated again here.
  let body: unknown;
  try {
    body = JSON.parse(event.rawBody);
  } catch {
    body = undefined;
  }
  const parsed =
    body === undefined
      ? ({ ok: false, reason: "body is not JSON" } as const)
      : parseRazorpayEvent(body);
  if (!parsed.ok) {
    await markSkipped(event.id, parsed.reason);
    return "skipped";
  }
  const outcome = await runRazorpayEvent(event.id, parsed.payload, {
    attempts: event.attempts + 1,
    mode,
  });
  return outcome.ok ? "recovered" : "still-failing";
}

/** Recorded, never processed, never retried. */
export async function markSkipped(eventId: string, reason: string) {
  await db.webhookEvent.update({
    where: { id: eventId },
    data: { status: "SKIPPED", processedAt: new Date(), error: reason },
  });
}

/**
 * Processes one stored event and records the outcome on its WebhookEvent row.
 * `retryable` tells the route whether to answer 5xx (ask Razorpay to redeliver)
 * or 2xx (do not). `attempts` is the row's count including this attempt.
 */
export async function runRazorpayEvent(
  eventId: string,
  payload: RazorpayEventPayload,
  opts: { attempts: number; mode: ProviderMode },
): Promise<{ ok: true } | { ok: false; retryable: boolean }> {
  const eventType = payload.event;
  try {
    const result = await processRazorpayEvent(payload, opts.mode);
    await db.webhookEvent.update({
      where: { id: eventId },
      data: {
        status: result.status === "processed" ? "PROCESSED" : "SKIPPED",
        processedAt: new Date(),
        error: result.status === "skipped" ? result.reason : null,
      },
    });
    return { ok: true };
  } catch (err) {
    const permanent = err instanceof PermanentEventError;
    const context = {
      level: "error" as const,
      tags: { webhook: "razorpay", eventType, permanent: String(permanent) },
      extra: { webhookEventId: eventId, attempts: opts.attempts },
    };
    if (permanent) {
      // Each permanent failure is its own money problem (a capture we cannot
      // apply), so it is keyed per event. The key is our row id for a
      // signature-verified event, which an outsider cannot mint.
      captureExceptionThrottled(`razorpay-event:permanent:${eventId}`, err, context);
    } else {
      // A retryable failure usually has one cause shared by every event of the
      // type (a database outage, a bug), so one report per type per window.
      captureExceptionThrottled(`razorpay-event:failed:${eventType}`, err, context);
    }
    const message = err instanceof Error ? err.message : String(err);
    await db.webhookEvent.update({
      where: { id: eventId },
      data: { status: "FAILED", error: permanent ? PERMANENT_PREFIX + message : message },
    });
    if (!permanent && isExhausted(opts.attempts)) {
      // Nothing retries it after this; it needs a person.
      captureMessageThrottled(
        "razorpay-event:exhausted",
        `razorpay webhook event failed ${MAX_EVENT_ATTEMPTS} times and will not be retried again`,
        {
          level: "error",
          tags: { webhook: "razorpay", eventType },
          extra: { webhookEventId: eventId, attempts: opts.attempts, error: message },
        },
      );
    }
    return { ok: false, retryable: !permanent };
  }
}
