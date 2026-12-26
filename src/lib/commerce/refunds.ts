import "server-only";

import * as Sentry from "@sentry/nextjs";

import { issueCreditNote } from "@/lib/commerce/invoices";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, refundRecipe } from "@/lib/commerce/ledger-recipes";
import { revokeCredentialsEarnedThrough } from "@/lib/credentials/revoke";
import { db } from "@/lib/db";
import { revokeCourseAccess } from "@/lib/learning/access-grants";
import { endRunWork, UNFINISHED_RUN_STATUSES } from "@/lib/learning/project-runs";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { getPaymentProvider } from "@/lib/payments";
import { ProviderRejectedError, type ProviderRefund } from "@/lib/payments/provider";

/**
 * Refund execution. A refund that has been approved sits in PROCESSING until
 * exactly one caller finalises it. Three callers can get there — the admin
 * action, the `refund.processed` webhook and the sweeper — so every step is
 * safe to run twice:
 *
 *   REQUESTED ──approve (CAS)──▶ PROCESSING ──finalizeRefund (CAS)──▶ PROCESSED
 *                                     └──────provider refuses───────▶ FAILED
 *
 * A timeout or 5xx from the provider is NOT a refusal: the refund may exist on
 * their side. The row stays in PROCESSING and the sweeper resolves it.
 */

export type RefundExecution =
  | { status: "processed" }
  /** The provider said no. Nothing was reversed on our side. */
  | { status: "failed"; reason: string }
  /** Outcome unknown (timeout / provider error). The sweeper will retry. */
  | { status: "pending" }
  /** Someone else already moved it out of PROCESSING. */
  | { status: "noop" };

/**
 * Asks the provider to refund (idempotently), then finalises. Safe to call
 * repeatedly for the same refund: the provider is asked whether it already
 * holds a refund for this id before a new one is created, and the create call
 * itself carries the refund id as its idempotency key.
 */
export async function executeRefund(
  refundId: string,
  opts: {
    /**
     * Where an unknown provider outcome is reported. Defaults to one Sentry
     * event; the sweeper collects them into one report per run instead.
     */
    onUnknownOutcome?: (err: unknown) => void;
  } = {},
): Promise<RefundExecution> {
  const refund = await db.refund.findUnique({
    where: { id: refundId },
    include: { payment: true },
  });
  if (!refund || refund.status !== "PROCESSING") return { status: "noop" };

  let providerRefund: ProviderRefund | null = null;
  if (refund.payment.provider === "RAZORPAY" && refund.payment.providerPaymentRef) {
    const provider = getPaymentProvider();
    const ref = refund.payment.providerPaymentRef;
    if (refund.payment.mode !== provider.mode()) {
      // These keys belong to the other provider account, so asking would be refused and the refund
      // wrongly marked failed. The deployment that holds the right keys finishes it.
      reportModeMismatch(refund.id, opts.onUnknownOutcome);
      return { status: "pending" };
    }
    try {
      providerRefund =
        (await provider.findRefund({ providerPaymentRef: ref, refundId: refund.id })) ??
        (await provider.refund({
          providerPaymentRef: ref,
          amountMinor: refund.amountMinor,
          refundId: refund.id,
        }));
    } catch (err) {
      const reportUnknown = (cause: unknown) => {
        if (opts.onUnknownOutcome) opts.onUnknownOutcome(cause);
        else {
          Sentry.captureException(cause, {
            tags: { area: "refund" },
            extra: { refundId: refund.id, note: "left in PROCESSING for the sweeper" },
          });
        }
      };
      if (!(err instanceof ProviderRejectedError)) {
        reportUnknown(err);
        return { status: "pending" };
      }
      // The key was already used: an earlier request of ours may have created
      // the refund after the lookup above missed it. Adopt it if so, rather than
      // failing a refund the customer is being paid. A lookup that itself fails
      // leaves the outcome unknown, not refused.
      let existing: ProviderRefund | null = null;
      if (err.reason === "idempotency-key-reused") {
        try {
          existing = await provider.findRefund({ providerPaymentRef: ref, refundId: refund.id });
        } catch (lookupErr) {
          reportUnknown(lookupErr);
          return { status: "pending" };
        }
      }
      if (!existing) {
        await markRefundFailed(refund.id, err.message);
        if (err.reason === "idempotency-key-reused") {
          Sentry.captureMessage("refund refused: its idempotency key was already used", {
            level: "error",
            tags: { area: "refund" },
            extra: { refundId: refund.id, note: "marked FAILED; check the payment at Razorpay" },
          });
        }
        return { status: "failed", reason: err.message };
      }
      providerRefund = existing;
    }
    if (providerRefund.status === "failed") {
      await markRefundFailed(refund.id, "The provider reported the refund as failed.");
      return { status: "failed", reason: "The payment provider could not process this refund." };
    }
  }

  const finalized = await finalizeRefund(refund.id, {
    providerRefundRef: providerRefund?.providerRefundRef ?? null,
  });
  return { status: finalized ? "processed" : "noop" };
}

function reportModeMismatch(refundId: string, onUnknownOutcome?: (err: unknown) => void) {
  const err = new Error("refund is for a payment taken in the other provider mode (test or live)");
  if (onUnknownOutcome) onUnknownOutcome(err);
  else Sentry.captureException(err, { tags: { area: "refund" }, extra: { refundId } });
}

/** PROCESSING → FAILED. Nothing was reversed while PROCESSING, so nothing is restored. */
async function markRefundFailed(refundId: string, failureReason: string) {
  await db.refund.updateMany({
    where: { id: refundId, status: "PROCESSING" },
    data: { status: "FAILED", failureReason: failureReason.slice(0, 500) },
  });
  Sentry.logger.info("refund failed at provider", { refundId });
}

/**
 * PROCESSING → PROCESSED plus every reversal, in one transaction: revoke
 * access, claw back seller earnings and platform fee, restate the order, issue
 * the GST credit note, notify. Returns false when another caller got there
 * first — the claim is the first statement, so the reversals run exactly once.
 */
export async function finalizeRefund(
  refundId: string,
  provider: { providerRefundRef: string | null },
): Promise<boolean> {
  // The money has already left at the provider, so the reversal is posted
  // regardless; a run that already had its verdict needs a person.
  let instanceUntouched = false;
  const finalized = await db.$transaction(async (tx) => {
    const claimed = await tx.refund.updateMany({
      where: { id: refundId, status: "PROCESSING" },
      data: {
        status: "PROCESSED",
        providerRefundRef: provider.providerRefundRef ?? undefined,
        processedAt: new Date(),
      },
    });
    if (claimed.count === 0) return false;

    const refund = await tx.refund.findUniqueOrThrow({
      where: { id: refundId },
      include: { orderItem: { include: { order: true } } },
    });
    const item = refund.orderItem;
    if (!item) return true;

    await tx.orderItem.update({
      where: { id: item.id },
      data: { fulfillmentStatus: "REFUNDED" },
    });
    // Only this purchase's grant ends: a licence, subscription or programme that also opens the
    // course keeps it open. A certificate earned only through the purchase goes with it.
    await revokeCourseAccess(tx, { orderItemId: item.id }, "REFUNDED");
    await revokeCredentialsEarnedThrough(tx, item.id);
    // Only an unfinished run is refunded: approval checked the rule under the run's lock, and nobody
    // can decide it while the refund is open. A PASSED run must never be overwritten (its credential
    // stands). Completed reviews and the mentor fees they earned stay: the platform bears them.
    const refunded = await tx.projectInstance.updateManyAndReturn({
      where: { orderItemId: item.id, status: { in: UNFINISHED_RUN_STATUSES } },
      data: { status: "REFUNDED" },
      select: { id: true },
    });
    await endRunWork(
      tx,
      refunded.map((run) => run.id),
    );
    if (item.itemType === "PROJECT" && refunded.length !== 1) instanceUntouched = true;

    // Refunds are whole items, so the reversal mirrors the item's sale posting exactly.
    if (refund.amountMinor !== item.totalMinor) {
      throw new Error(
        `refund ${refund.id} is not for the whole order item; partial reversal is not supported`,
      );
    }
    await postLedgerTransaction(tx, {
      kind: "REFUND",
      idempotencyKey: ledgerKeys.refund(refund.id),
      currency: refund.currency,
      lines: refundRecipe(item),
      paymentId: refund.paymentId,
      orderItemId: item.id,
      refundId: refund.id,
      memo: `Refund: ${item.titleSnapshot}`,
    });

    // Order status
    const remaining = await tx.orderItem.count({
      where: { orderId: item.orderId, fulfillmentStatus: { not: "REFUNDED" } },
    });
    await tx.order.update({
      where: { id: item.orderId },
      data: { status: remaining === 0 ? "REFUNDED" : "PARTIALLY_REFUNDED" },
    });

    // GST credit note for the refunded item, against the invoice it was sold on.
    await issueCreditNote(tx, {
      orderId: item.orderId,
      paymentId: refund.paymentId,
      refundId: refund.id,
      currency: refund.currency,
      line: {
        orderItemId: item.id,
        description: item.titleSnapshot,
        quantity: item.quantity,
        totalMinor: item.totalMinor,
        taxMinor: item.taxMinor,
        taxRateBps: item.taxRateBps,
      },
    });

    await tx.notification.create({
      data: {
        userId: item.order.userId,
        category: "REFUND",
        title: "Refund processed",
        body: `Your refund for "${item.titleSnapshot}" is on its way (5–7 business days).`,
        actionUrl: "/learn/orders",
      },
    });
    return true;
    // Many statements (claim, access, ledger, credit note) at ~200 ms each: the 5 s default is too short.
  }, { timeout: 15_000, maxWait: 5_000 });

  if (finalized) Sentry.logger.info("refund processed", { refundId });
  if (finalized && instanceUntouched) {
    Sentry.captureMessage("refund finalised for a project that already had its verdict", {
      level: "error",
      tags: { area: "refund" },
      extra: { refundId, note: "instance status left as is; check the mentor fee and credential" },
    });
  }
  return finalized;
}

/**
 * Sweeper: refunds left in PROCESSING — the action crashed or the provider
 * timed out between the approval and the commit. `decidedAt` is when it entered
 * PROCESSING; the grace period keeps the sweeper off a refund an admin action
 * is still working on.
 *
 * `updatedAt` of a PROCESSING refund is when it was last tried. The one tried longest
 * ago goes first, so refunds the provider keeps leaving open cannot hold back the rest.
 */
export async function sweepStuckRefunds(now = new Date()) {
  // A database shared by test and live deployments holds both kinds; each sweeps its own.
  const mode = getPaymentProvider().mode();
  const stuck = await db.refund.findMany({
    where: {
      OR: [{ payment: { provider: { not: "RAZORPAY" } } }, ...(mode ? [{ payment: { mode } }] : [])],
      status: "PROCESSING",
      decidedAt: { lt: new Date(now.getTime() - 10 * 60_000) },
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: 20,
    select: { id: true, updatedAt: true },
  });
  const tally = { processed: 0, failed: 0, pending: 0 };
  // One report per run: a provider outage leaves every stuck refund pending
  // for the same reason.
  const failures = createRunReporter("refund-sweep");
  for (const { id, updatedAt } of stuck) {
    try {
      // Recorded before trying, so a refund that always fails still moves to the back.
      const claimed = await db.refund.updateMany({
        where: { id, status: "PROCESSING", updatedAt },
        data: { updatedAt: now },
      });
      if (claimed.count !== 1) continue;
      const result = await executeRefund(id, {
        onUnknownOutcome: (err) =>
          failures.add("provider-outcome-unknown", err, { refundId: id }, "warning"),
      });
      if (result.status === "processed") tally.processed += 1;
      else if (result.status === "failed") tally.failed += 1;
      else if (result.status === "pending") tally.pending += 1;
    } catch (err) {
      // One refund that cannot be finalised must not stop the rest.
      failures.add("finalise-failed", err, { refundId: id });
      tally.pending += 1;
    }
  }
  failures.flush();
  return tally;
}
