import "server-only";

import * as Sentry from "@sentry/nextjs";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { leaveToFinished } from "@/lib/commerce/cohort-refunds";
import { lockPayment, refundHold } from "@/lib/commerce/dispute-hold";
import { stopLostDisputeForStaff } from "@/lib/commerce/disputes";
import { issueCreditNote } from "@/lib/commerce/invoices";
import { ledgerKeys, splitSale } from "@/lib/commerce/ledger-recipes";
import { halfRefundMinor } from "@/lib/commerce/project-refund";
import { isStartedByStaff } from "@/lib/commerce/refund-terms";
import { itemLine, restateOrder, reverseOrderItem } from "@/lib/commerce/sale-reversal";
import { chatsChanged } from "@/lib/chat/sync";
import { db } from "@/lib/db";
import { giveLateDaysBeforeRefund, resumeAfterRefund } from "@/lib/learning/due-dates";
import {
  isBeforeKickoff,
  lockRun,
  OWED_REFUND_WHERE,
  runStateSelect,
} from "@/lib/learning/project-runs";
import { formatMoney } from "@/lib/money";
import { eventNoticeKey, queueEventEmail, refundSentWords } from "@/lib/event-emails";
import { notify } from "@/lib/notices";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { getPaymentProvider } from "@/lib/payments";
import { ProviderRejectedError, type ProviderRefund } from "@/lib/payments/provider";
import { timeIsUp, type Until } from "@/lib/timed-steps";

type Tx = Prisma.TransactionClient;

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
 *
 * FAILED is final for a row, but the money is still owed (`OWED_REFUND_WHERE`) until `failureClosedAt`: staff try
 * again (`retryFailedRefund`), it turns out to have been sent (`adoptSentRefund`), or staff close it. Another
 * attempt is a new row, so a new idempotency key, that keeps the amount, the reason and when it was asked for.
 */

export type RefundExecution =
  | { status: "processed" }
  /** The provider said no. Nothing was reversed on our side. */
  | { status: "failed"; reason: string }
  /** Outcome unknown (timeout / provider error). The sweeper will retry. */
  | { status: "pending" }
  /** Not sent: its buyer has completed the course of the cancelled cohort since, and was asked (`leaveToFinished`). */
  | { status: "left-to-buyer" }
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
      providerRefund = await provider.findRefund({ providerPaymentRef: ref, refundId: refund.id });
      if (!providerRefund) {
        // The provider has not been asked yet, and a dispute opened since the approval. Sending the
        // money now could pay the customer twice, so it waits for the bank and ends if the bank paid.
        const hold = await refundHold(db, refund.paymentId);
        if (hold?.outcome === "wait") {
          if ("partlyLostDisputeId" in hold) await stopLostDisputeForStaff(hold.partlyLostDisputeId);
          return { status: "pending" };
        }
        if (hold?.outcome === "bank-paid") {
          const reason = "The bank has already returned this payment to the customer in a dispute.";
          await failRefund(refund.id, reason, { owed: false });
          return { status: "failed", reason };
        }
        if (await providerRefundedMore(refund, ref)) {
          // Either our own earlier request that the lookup missed, or money that our books do not know.
          providerRefund = await provider.findRefund({
            providerPaymentRef: ref,
            refundId: refund.id,
          });
          if (!providerRefund) {
            const reason =
              "Not sent: Razorpay shows more refunded on this payment than our books. Look at the payment's refunds in the Razorpay dashboard. If one of them paid this back, or is for something else, enter its id here.";
            await failRefund(refund.id, reason);
            Sentry.captureMessage("refund stopped: the provider has refunded more than our books", {
              level: "error",
              tags: { area: "refund" },
              extra: { refundId: refund.id, paymentId: refund.paymentId },
            });
            return { status: "failed", reason };
          }
        }
        // The last look before the money goes: approved a moment ago, or found by the sweeper much later. Never when the
        // provider has it already, because then it only has to be recorded.
        if (!providerRefund && (await leftBeforeSending(refund))) return { status: "left-to-buyer" };
        providerRefund ??= await provider.refund({
          providerPaymentRef: ref,
          amountMinor: refund.amountMinor,
          refundId: refund.id,
        });
      }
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
        await failRefund(refund.id, err.message);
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
      await failRefund(refund.id, "The provider reported the refund as failed.");
      return { status: "failed", reason: "The payment provider could not process this refund." };
    }
  }

  const finalized = await finalizeRefund(refund.id, {
    providerRefundRef: providerRefund?.providerRefundRef ?? null,
  });
  return { status: finalized ? "processed" : "noop" };
}

const leftBeforeSending = (refund: { id: string; paymentId: string }) =>
  db.$transaction(async (tx) => {
    await lockPayment(tx, { id: refund.paymentId });
    return leaveToFinished(tx, refund.id, new Date());
  });

function reportModeMismatch(refundId: string, onUnknownOutcome?: (err: unknown) => void) {
  const err = new Error("refund is for a payment taken in the other provider mode (test or live)");
  if (onUnknownOutcome) onUnknownOutcome(err);
  else Sentry.captureException(err, { tags: { area: "refund" }, extra: { refundId } });
}

/**
 * Whether the provider has refunded more on the payment than we can explain: our finished refunds, others of ours
 * that it holds already, and dashboard refunds that staff recorded. The provider is asked first, so a refund that finishes meanwhile only adds to our side.
 */
async function providerRefundedMore(
  refund: { id: string; paymentId: string },
  providerPaymentRef: string,
): Promise<boolean> {
  const provider = getPaymentProvider();
  const theirs = await provider.fetchRefundedMinor({ providerPaymentRef });
  if (theirs === 0n) return false;
  const [others, external] = await Promise.all([
    db.refund.findMany({
      where: {
        paymentId: refund.paymentId,
        id: { not: refund.id },
        status: { in: ["PROCESSED", "PROCESSING"] },
      },
      select: { id: true, status: true, amountMinor: true },
    }),
    db.externalRefund.aggregate({
      where: { paymentId: refund.paymentId },
      _sum: { amountMinor: true },
    }),
  ]);
  let known = external._sum.amountMinor ?? 0n;
  for (const other of others) {
    // One that has not been sent explains nothing, and would hide a dashboard refund.
    const sent =
      other.status === "PROCESSED"
        ? other
        : await provider.findRefund({ providerPaymentRef, refundId: other.id });
    if (sent && sent.status !== "failed") known += other.amountMinor;
  }
  return theirs > known;
}

/**
 * PROCESSING → FAILED. Nothing was reversed while PROCESSING, so nothing is restored. `owed` is false when the
 * customer has the money already.
 */
export async function failRefund(
  refundId: string,
  failureReason: string,
  opts: { owed?: boolean; providerRefundRef?: string } = {},
) {
  const { owed = true, providerRefundRef } = opts;
  await db.$transaction(async (tx) => {
    const failed = await tx.refund.updateMany({
      where: { id: refundId, status: "PROCESSING" },
      data: {
        status: "FAILED",
        failureReason: failureReason.slice(0, 500),
        providerRefundRef,
        failureClosedAt: owed ? undefined : new Date(),
      },
    });
    if (failed.count === 1 && owed) await announceFailedRefund(tx, refundId);
  });
  Sentry.logger.info("refund failed at provider", { refundId });
}

/** Tells the student that the money has not gone out, and staff that it is owed. */
export async function announceFailedRefund(tx: Tx, refundId: string) {
  const refund = await tx.refund.findUniqueOrThrow({
    where: { id: refundId },
    include: {
      orderItem: { select: { title: true, productType: true } },
      payment: { select: { order: { select: { userId: true, orderNo: true } } } },
    },
  });
  const amount = formatMoney(refund.amountMinor, refund.currency);
  const { order } = refund.payment;
  if (order) {
    await notify(tx, {
      userId: order.userId,
      kind: "payment",
      category: "REFUND",
      title: "Your refund has not gone out yet",
      body: `We approved your refund of ${amount}${refund.orderItem ? ` for “${refund.orderItem.title}”` : ""}, but the payment company could not send it. We're working on it, and you don't have to do anything.${refund.orderItem?.productType === "PROJECT" ? " The amount stays as it was when you asked. Your project waits until this is settled." : ""}`,
      actionUrl: "/learn/orders",
    });
  }
  await notifyStaff(tx, {
    category: "REFUND",
    title: "A refund did not go out",
    body: `${amount} is still owed${order ? ` on order #${order.orderNo}` : ""}${refund.orderItem ? ` for “${refund.orderItem.title}”` : ""}. Try it again on the Refunds page.`,
    actionUrl: "/admin/refunds",
  });
}

type FailedRefund = Prisma.RefundGetPayload<object>;

/** The refunds of the same thing: the order item, or the payment when it bought nothing. */
const sameTarget = (refund: Pick<FailedRefund, "paymentId" | "orderItemId">) => ({
  paymentId: refund.paymentId,
  orderItemId: refund.orderItemId,
});

/** Closes a failed refund and puts a new attempt in PROCESSING in its place. The caller holds the payment's lock. */
async function nextAttempt(
  tx: Tx,
  failed: FailedRefund,
  decidedById: string | null,
): Promise<string> {
  const now = new Date();
  await tx.refund.updateMany({
    where: { ...sameTarget(failed), ...OWED_REFUND_WHERE },
    data: { failureClosedAt: now },
  });
  const { paymentId, orderItemId, kind, amountMinor, currency, reason, note } = failed;
  const { requestedById, createdAt } = failed;
  const { id } = await tx.refund.create({
    data: {
      paymentId,
      orderItemId,
      kind,
      amountMinor,
      currency,
      reason,
      note,
      requestedById,
      createdAt,
      status: "PROCESSING",
      decidedById,
      decidedAt: now,
    },
    select: { id: true },
  });
  return id;
}

/**
 * Finishes a refund that we had marked FAILED and that the provider did send. When something else has taken its
 * place, a newer refund or a lost dispute, nothing is posted and staff are told, because the customer may have been
 * paid twice. `staffUserId`: staff found the money themselves (`settleByProviderRefund`), so it must still be owed.
 */
export async function adoptSentRefund(
  refundId: string,
  providerRefundRef: string,
  staffUserId?: string,
): Promise<"processed" | "conflict" | "noop"> {
  const result = await db.$transaction(async (tx) => {
    const named = await tx.refund.findUniqueOrThrow({
      where: { id: refundId },
      select: { paymentId: true },
    });
    await lockPayment(tx, { id: named.paymentId });
    const failed = await tx.refund.findFirst({
      where: { id: refundId, ...(staffUserId ? OWED_REFUND_WHERE : { status: "FAILED" as const }) },
    });
    if (!failed) return "noop" as const;
    if (staffUserId && (await tx.externalRefund.count({ where: { providerRefundRef } })) > 0) {
      return "noop" as const;
    }
    const [live, item, repostedHere] = await Promise.all([
      tx.refund.count({
        where: { ...sameTarget(failed), status: { notIn: ["FAILED", "REJECTED"] } },
      }),
      failed.orderItemId
        ? tx.orderItem.findUniqueOrThrow({
            where: { id: failed.orderItemId },
            select: { fulfillmentStatus: true },
          })
        : null,
      tx.ledgerTransaction.count({ where: { idempotencyKey: ledgerKeys.refundFailed(failed.id) } }),
    ]);
    // Closed means that something else has settled what this one had put back, a lost dispute for example.
    const saleStands =
      !item ||
      item.fulfillmentStatus === "FULFILLED" ||
      (repostedHere > 0 && failed.failureClosedAt === null);
    if (live > 0 || !saleStands) {
      await notifyStaff(tx, {
        category: "REFUND",
        title: "A customer may have been refunded twice",
        body: `Razorpay sent ${formatMoney(failed.amountMinor, failed.currency)} (${providerRefundRef}) for a refund that we had marked as failed, and it has been replaced since. Compare the payment in the Razorpay dashboard with our books before anything else is sent.`,
        actionUrl: "/admin/refunds",
      });
      return "conflict" as const;
    }
    // The reference names one row, and the failed one may have a reversal of its own already.
    await tx.refund.updateMany({
      where: { ...sameTarget(failed), status: "FAILED", providerRefundRef },
      data: { providerRefundRef: null },
    });
    const id = await nextAttempt(tx, failed, staffUserId ?? failed.decidedById);
    if (staffUserId) {
      await writeAudit(tx, {
        actorId: staffUserId,
        actorKind: "ADMIN",
        action: "refund.already_paid_back",
        entityType: "Refund",
        entityId: refundId,
        changes: [
          { field: "settledBy", after: id },
          { field: "providerRefundRef", after: providerRefundRef },
        ],
      });
    }
    return { id, ...(await finalizeInTx(tx, id, { providerRefundRef })) };
  }, FINALIZE_TX_OPTIONS);
  if (typeof result === "string") {
    if (result === "conflict") {
      Sentry.captureMessage("a refund marked failed was paid after it was replaced", {
        level: "error",
        tags: { area: "refund" },
        extra: { refundId, providerRefundRef },
      });
    }
    return result;
  }
  reportFinalized(result.id, result);
  return "processed";
}

export type RefundRetry = RefundExecution | { status: "refused"; reason: string };

/** Staff try a failed refund again: the same amount, reason and moment of asking, under a new id. */
export async function retryFailedRefund(refundId: string, staffUserId: string): Promise<RefundRetry> {
  const gone = { status: "refused", reason: "Refund not found or already settled." } as const;
  const failed = await db.refund.findFirst({
    where: { id: refundId, ...OWED_REFUND_WHERE },
    include: { payment: true },
  });
  if (!failed) return gone;
  const { provider: kind, providerPaymentRef, mode } = failed.payment;
  if (kind === "RAZORPAY" && providerPaymentRef) {
    const provider = getPaymentProvider();
    if (provider.mode() !== mode) {
      return {
        status: "refused",
        reason: "This payment was taken with the other Razorpay account (test or live).",
      };
    }
    // An earlier attempt may have gone out after all. Then that one is finished and nothing is sent.
    const earlier = await db.refund.findMany({
      where: { ...sameTarget(failed), status: "FAILED" },
      orderBy: { id: "asc" },
      select: { id: true },
    });
    try {
      for (const { id } of earlier) {
        const sent = await provider.findRefund({ providerPaymentRef, refundId: id });
        if (!sent || sent.status === "failed") continue;
        const adopted = await adoptSentRefund(id, sent.providerRefundRef);
        if (adopted === "processed") return { status: "processed" };
        return {
          status: "refused",
          reason: "Razorpay already sent an earlier attempt. Check the payment in its dashboard.",
        };
      }
    } catch (err) {
      Sentry.captureException(err, { tags: { area: "refund" }, extra: { refundId } });
      return { status: "refused", reason: "Razorpay could not be asked. Try again in a few minutes." };
    }
  }

  const attempt = await db.$transaction(async (tx) => {
    await lockPayment(tx, { id: failed.paymentId });
    const current = await tx.refund.findFirst({ where: { id: refundId, ...OWED_REFUND_WHERE } });
    if (!current) return gone;
    if (await refundHold(tx, failed.paymentId)) {
      return {
        status: "refused" as const,
        reason: "The customer's bank has disputed this payment. Wait for its decision.",
      };
    }
    if (await leaveToFinished(tx, refundId, new Date())) return { status: "left-to-buyer" as const };
    const id = await nextAttempt(tx, current, staffUserId);
    await writeAudit(tx, {
      actorId: staffUserId,
      actorKind: "ADMIN",
      action: "refund.retried",
      entityType: "Refund",
      entityId: refundId,
      changes: [{ field: "newAttempt", after: id }],
    });
    return { status: "claimed" as const, id };
  });
  return attempt.status === "claimed" ? executeRefund(attempt.id) : attempt;
}

/**
 * Staff name a refund that someone made in the Razorpay dashboard. `OWED`: it paid this failed refund back, so ours
 * is finished with it. `OTHER`: it was for something else, so it is recorded and explains Razorpay's total. Either
 * way Razorpay is asked first, and nothing is taken on trust. Returns why not, or null.
 */
export async function settleByProviderRefund(input: {
  refundId: string;
  providerRefundRef: string;
  as: "OWED" | "OTHER";
  staffUserId: string;
}): Promise<string | null> {
  const { refundId, providerRefundRef, staffUserId } = input;
  const gone = "Refund not found or already settled.";
  const failed = await db.refund.findFirst({
    where: { id: refundId, ...OWED_REFUND_WHERE },
    include: { payment: true },
  });
  if (!failed) return gone;
  const { providerPaymentRef, mode } = failed.payment;
  const provider = getPaymentProvider();
  if (!providerPaymentRef || provider.mode() !== mode) {
    return "This payment was not taken with the Razorpay account that is connected here.";
  }
  const found = await provider
    .fetchRefund({ providerPaymentRef, providerRefundRef })
    .catch((err: unknown) => {
      Sentry.captureException(err, { tags: { area: "refund" }, extra: { refundId } });
      return "unknown" as const;
    });
  if (found === "unknown") return "Razorpay could not be asked. Try again in a few minutes.";
  if (!found) return "Razorpay has no refund with this id on this payment.";
  if (found.status !== "processed") {
    return `Razorpay says that this refund is ${found.status}, not processed.`;
  }

  // One of ours: a row that holds the reference, or the row named in what we sent.
  const used = "This refund is already in our books.";
  const ours = await db.refund.findMany({
    where: { OR: [{ providerRefundRef }, ...(found.refundId ? [{ id: found.refundId }] : [])] },
    select: { status: true, paymentId: true, orderItemId: true },
  });
  const earlierAttempt = (r: (typeof ours)[number]) =>
    input.as === "OWED" &&
    r.status === "FAILED" &&
    r.paymentId === failed.paymentId &&
    r.orderItemId === failed.orderItemId;
  if (!ours.every(earlierAttempt)) return used;

  if (input.as === "OWED") {
    if (found.amountMinor !== failed.amountMinor || found.currency !== failed.currency) {
      return `This refund is for ${formatMoney(found.amountMinor, found.currency || failed.currency)}, and ${formatMoney(failed.amountMinor, failed.currency)} is owed.`;
    }
    if ((await db.externalRefund.count({ where: { providerRefundRef } })) > 0) return used;
    const adopted = await adoptSentRefund(refundId, providerRefundRef, staffUserId);
    if (adopted === "conflict") return "Something else has settled this already. See the notice.";
    return adopted === "processed" ? null : gone;
  }

  return db.$transaction(async (tx) => {
    await lockPayment(tx, { id: failed.paymentId });
    if ((await tx.refund.count({ where: { providerRefundRef } })) > 0) return used;
    const recorded = await tx.externalRefund.createMany({
      data: {
        paymentId: failed.paymentId,
        providerRefundRef,
        amountMinor: found.amountMinor,
        currency: found.currency,
        recordedById: staffUserId,
      },
      skipDuplicates: true,
    });
    if (recorded.count !== 1) return used;
    await writeAudit(tx, {
      actorId: staffUserId,
      actorKind: "ADMIN",
      action: "refund.external_recorded",
      entityType: "Payment",
      entityId: failed.paymentId,
      changes: [
        { field: "providerRefundRef", after: providerRefundRef },
        { field: "amountMinor", after: found.amountMinor.toString() },
      ],
    });
    return null;
  });
}

/**
 * Staff close a failed refund because the student keeps what they bought. Not for one paid another way: the books
 * would still show the sale. Returns why it cannot be closed, or null.
 */
export async function closeFailedRefund(
  refundId: string,
  staffUserId: string,
): Promise<string | null> {
  const gone = "Refund not found or already settled.";
  const named = await db.refund.findFirst({
    where: { id: refundId, ...OWED_REFUND_WHERE },
    select: { paymentId: true },
  });
  if (!named) return gone;
  return db.$transaction(async (tx) => {
    await lockPayment(tx, { id: named.paymentId });
    const refund = await tx.refund.findUniqueOrThrow({
      where: { id: refundId },
      include: { orderItem: { include: { order: true, projectRun: { select: { id: true } } } } },
    });
    const item = refund.orderItem;
    if (item?.fulfillmentStatus !== "FULFILLED") {
      return "The buyer has nothing for this money, so it can only be refunded.";
    }
    const runId = item.projectRun?.id;
    if (runId) await lockRun(tx, runId);
    const now = new Date();
    const closed = await tx.refund.updateMany({
      where: { id: refundId, ...OWED_REFUND_WHERE },
      data: { failureClosedAt: now },
    });
    if (closed.count !== 1) return gone;
    // When the first attempt at this request took the mentor off. A later attempt may not have got that far.
    const { _min: first } = await tx.refund.aggregate({
      where: { ...sameTarget(refund), status: "FAILED", createdAt: refund.createdAt },
      _min: { processedAt: true },
    });
    if (runId && first.processedAt) {
      const run = await tx.projectRun.findUniqueOrThrow({
        where: { id: runId },
        select: runStateSelect,
      });
      // The refund took the mentor off, so the 7 days without one count from now, when the project goes on.
      // Before the start they decide nothing, and moving them could make the kickoff look held.
      if (!isBeforeKickoff(run, now)) {
        await tx.mentorAssignment.updateMany({
          where: { projectRunId: runId, unassignedAt: { gte: first.processedAt } },
          data: { unassignedAt: now },
        });
      }
    }
    if (runId) {
      const actor = { userId: staffUserId, kind: "ADMIN" as const };
      await resumeAfterRefund(tx, runId, refund, actor, now);
    }
    await writeAudit(tx, {
      actorId: staffUserId,
      actorKind: "ADMIN",
      action: "refund.failure_closed",
      entityType: "Refund",
      entityId: refundId,
      changes: [{ field: "failureClosedAt", after: now.toISOString() }],
    });
    await notify(tx, {
      userId: item.order.userId,
      kind: "payment",
      category: "REFUND",
      title: "Your refund request is closed",
      body: `No refund was sent for “${item.title}”, and you keep it. If that isn't what you agreed with us, contact support.`,
      actionUrl: "/learn/orders",
    });
    return null;
  });
}

/**
 * PROCESSING → PROCESSED plus every reversal, in one transaction: revoke
 * access, claw back seller earnings and platform fee, restate the order, issue
 * the credit note, notify. Returns false when another caller got there
 * first — the claim is the first statement, so the reversals run exactly once.
 */
export async function finalizeRefund(
  refundId: string,
  provider: { providerRefundRef: string | null },
): Promise<boolean> {
  const result = await db.$transaction(
    (tx) => finalizeInTx(tx, refundId, provider),
    FINALIZE_TX_OPTIONS,
  );
  reportFinalized(refundId, result);
  return result.finalized;
}

/** Many statements (claim, access, ledger, credit note) at ~200 ms each: the 5 s default is too short. */
const FINALIZE_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

/** `runUntouched`: the money has left, but the run already had its verdict, so a person must look. */
type Finalized = { finalized: boolean; runUntouched: boolean };

async function finalizeInTx(
  tx: Tx,
  refundId: string,
  provider: { providerRefundRef: string | null },
): Promise<Finalized> {
  const claimed = await tx.refund.updateMany({
    where: { id: refundId, status: "PROCESSING" },
    data: {
      status: "PROCESSED",
      providerRefundRef: provider.providerRefundRef ?? undefined,
      processedAt: new Date(),
    },
  });
  if (claimed.count === 0) return { finalized: false, runUntouched: false };

  const refund = await tx.refund.findUniqueOrThrow({
    where: { id: refundId },
    include: { orderItem: { include: { order: true, projectRun: { select: { id: true } } } } },
  });
  const item = refund.orderItem;
  if (!item) return { finalized: true, runUntouched: false };

  // A refund is a whole item or half of a project. Anything else is a mistake, and is never posted.
  const isHalf =
    refund.kind === "PARTIAL" &&
    item.productType === "PROJECT" &&
    refund.amountMinor === halfRefundMinor(item.totalMinor);
  if (refund.amountMinor !== item.totalMinor && !isHalf) {
    throw new Error(`refund ${refund.id} is neither the whole order item nor half of a project`);
  }
  const { returned } = splitSale(item, refund.amountMinor);
  const runId = item.projectRun?.id;
  // Staff approved it, so there is someone to put on record.
  if (runId && refund.decidedById) {
    // The item before the run, the order in which everyone takes them.
    await tx.$queryRaw`SELECT "id" FROM "order_items" WHERE "id" = ${item.id}::uuid FOR NO KEY UPDATE`;
    await lockRun(tx, runId);
    const actor = { userId: refund.decidedById, kind: "ADMIN" as const };
    await giveLateDaysBeforeRefund(tx, runId, refund.createdAt, actor);
  }
  // Approval checked under the run's lock that it was unfinished, and nobody can decide it while the
  // refund is open.
  const reversed = await reverseOrderItem(tx, item, returned, {
    kind: "REFUND",
    idempotencyKey: ledgerKeys.refund(refund.id),
    currency: refund.currency,
    paymentId: refund.paymentId,
    refundId: refund.id,
    memo: `Refund: ${item.title}`,
  });
  await restateOrder(tx, item.orderId);

  // Credit note for the refunded item, against the invoice it was sold on.
  await issueCreditNote(tx, {
    original: { orderId: item.orderId },
    paymentId: refund.paymentId,
    cause: { refundId: refund.id },
    currency: refund.currency,
    lines: [itemLine(item, returned)],
  });

  await notify(tx, {
    userId: item.order.userId,
    kind: "payment",
    category: "REFUND",
    title: "Refund processed",
    body: `Your refund of ${formatMoney(refund.amountMinor, refund.currency)} for "${item.title}" is on its way (5–7 business days). ${(await refundSentWords(tx, refund.id)).join(" ")}`.trim(),
    actionUrl: "/learn/orders",
    dedupeKey: eventNoticeKey("refund-sent", refund.id),
  });
  await queueEventEmail(tx, "refund-sent", refund.id);
  // Staff may give back a project that has its result: that is meant, and nobody has to look.
  const meant = isStartedByStaff(refund, item.order.userId);
  return { finalized: true, runUntouched: reversed.runAlreadyDecided && !meant };
}

function reportFinalized(refundId: string, { finalized, runUntouched }: Finalized) {
  if (finalized) {
    Sentry.logger.info("refund processed", { refundId });
    chatsChanged({ all: true });
  }
  if (runUntouched) {
    Sentry.captureMessage("refund finalised for a project that already had its verdict", {
      level: "error",
      tags: { area: "refund" },
      extra: { refundId, note: "instance status left as is; check the mentor fee and credential" },
    });
  }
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
export async function sweepStuckRefunds(now = new Date(), until: Until = Infinity) {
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
    if (timeIsUp(until)) break;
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
