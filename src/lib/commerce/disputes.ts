import "server-only";

import * as Sentry from "@sentry/nextjs";

import type { Payment, PaymentDispute, Prisma } from "@/generated/prisma/client";
import type { DisputeStaffReason, ProviderMode } from "@/generated/prisma/enums";
import { lockPayment, saleLeftOn, type SoldItem } from "@/lib/commerce/dispute-hold";
import {
  DISPUTE_STATUS_BY_EVENT,
  disputeStep,
  isFinalDispute,
  isAllThatWasLeft,
} from "@/lib/commerce/dispute-rules";
import { issueCreditNote } from "@/lib/commerce/invoices";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import {
  ledgerKeys,
  reverseLines,
  type LedgerAccountRef,
  type LedgerLine,
} from "@/lib/commerce/ledger-recipes";
import { itemLine, restateOrder, reverseOrderItem } from "@/lib/commerce/sale-reversal";
import { db } from "@/lib/db";
import { formatIstDateTime } from "@/lib/ist";
import { revokeCourseAccess } from "@/lib/learning/access-grants";
import { OWED_REFUND_WHERE } from "@/lib/learning/project-runs";
import { formatMoney } from "@/lib/money";
import { notifyStaff, notifyStaffDaily } from "@/lib/observability/staff-notice";
import {
  captureExceptionThrottled,
  createRunReporter,
} from "@/lib/observability/throttled-capture";
import { getPaymentProvider } from "@/lib/payments";
import { cancelRazorpaySubscription, fetchRazorpaySubscription } from "@/lib/payments/razorpay";
import type { RazorpayEventPayload } from "@/lib/payments/razorpay-event-schema";

/**
 * Payment disputes (chargebacks). Razorpay's events move one row per dispute; while it holds
 * (`dispute-hold.ts`) nothing leaves on that payment. A lost one reverses the sale exactly once, in the
 * transaction that records the loss. Anything that is not the plain case, a loss of all that was left of
 * a payment of ours, is left to staff with the hold on (`dispute-decision.ts`). Evidence is sent from the Razorpay dashboard.
 */

type Tx = Prisma.TransactionClient;

/**
 * Reversing takes about 12 round trips per order item and 25 for the rest, and a cart has no size limit. At
 * a slow 200 ms each, 60 s is room for about 20 items; an order that takes longer rolls back whole, stays
 * held and is retried. Nothing else waits on these locks except a refund or dispute of the same payment.
 */
export const DISPUTE_TX_OPTIONS = { timeout: 60_000, maxWait: 5_000 };

/** How long the sweep leaves a mandate alone after trying to cancel it. */
const MANDATE_RETRY_MS = 3_600_000;

/** Staff are reminded daily from this long before the reply is due. */
const REMIND_BEFORE_MS = 3 * 86_400_000;

/** Work for after the commit: a report, and a mandate to cancel at Razorpay. */
type AfterCommit = {
  report?: string;
  /** The mandate of a membership that ended here, still to be cancelled at Razorpay. */
  mandateToCancel?: string;
};

/** Applies one `payment.dispute.*` event. Safe for events that arrive twice, late or out of order. */
export async function recordDisputeEvent(
  payload: RazorpayEventPayload,
  mode: ProviderMode,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const status = DISPUTE_STATUS_BY_EVENT[payload.event];
  if (!status) return { ok: false, reason: `dispute event ${payload.event} is not known` };
  const entity = payload.payload?.dispute?.entity;
  const providerPaymentRef = entity?.payment_id ?? payload.payload?.payment?.entity?.id;
  if (!entity?.id || !providerPaymentRef || !entity.amount || !entity.currency) {
    return {
      ok: false,
      reason: "dispute event without a dispute id, payment id, amount or currency",
    };
  }
  const providerDisputeRef = entity.id;
  const at = payload.created_at ? new Date(payload.created_at * 1000) : null;
  const phase = entity.phase ?? null;
  const facts = {
    status,
    phase,
    reason: entity.reason_description ?? entity.reason_code ?? undefined,
    amountMinor: BigInt(entity.amount),
    amountDeductedMinor: BigInt(entity.amount_deducted ?? 0),
    currency: entity.currency,
    respondBy: entity.respond_by ? new Date(entity.respond_by * 1000) : undefined,
    lastEventAt: at ?? new Date(),
    decidedAt: isFinalDispute(status) ? (at ?? new Date()) : null,
  };

  const { dispute, after } = await db.$transaction(async (tx) => {
    const paymentId = await lockPayment(tx, { providerPaymentRef, mode });
    const [created] = await tx.paymentDispute.createManyAndReturn({
      data: [
        {
          ...facts,
          mode,
          providerDisputeRef,
          providerPaymentRef,
          paymentId,
          staffReason: paymentId ? null : ("UNKNOWN_PAYMENT" as const),
        },
      ],
      skipDuplicates: true,
      select: { id: true },
    });
    if (created) {
      const outcome = await settle(tx, created.id);
      const row = await tx.paymentDispute.findUniqueOrThrow({ where: { id: created.id } });
      // A decision and a stop for staff write their own notices.
      if (!isFinalDispute(status) || row.staffReason === "UNKNOWN_PAYMENT") {
        await notifyStaff(tx, openedNotice(row));
      }
      if (row.staffReason === "UNKNOWN_PAYMENT") {
        outcome.report = "a payment dispute names a payment we do not have";
      } else if (!isFinalDispute(status)) {
        outcome.report = "a customer's bank opened a payment dispute";
      }
      return { dispute: row, after: outcome };
    }

    await tx.$queryRaw`
      SELECT "id" FROM "payment_disputes"
      WHERE "provider" = 'RAZORPAY' AND "provider_dispute_ref" = ${providerDisputeRef} FOR UPDATE`;
    const held = await tx.paymentDispute.findFirstOrThrow({ where: { providerDisputeRef, mode } });
    const linked = paymentId && !held.paymentId ? await linkPayment(tx, held, paymentId) : false;

    const step = disputeStep(held, { status, phase, at });
    if (step === "contradicts") {
      await tx.paymentDispute.updateMany({
        where: { id: held.id, status: held.status },
        data: {
          lastEventAt: facts.lastEventAt,
          // What the bank took now decides what staff may choose.
          ...(facts.amountDeductedMinor > 0n
            ? { amountDeductedMinor: facts.amountDeductedMinor }
            : {}),
        },
      });
      const report = await stopForStaff(tx, held.id, "CHANGED_AFTER_DECISION");
      return { dispute: held, after: { report } };
    }
    if (step === "ignore" && !linked) {
      // A repeat may be the retry of an event whose process died before it reached Razorpay.
      return { dispute: held, after: { mandateToCancel: held.mandateToCancel ?? undefined } };
    }
    if (step === "apply") {
      const moved = await tx.paymentDispute.updateMany({
        where: { id: held.id, status: held.status },
        data: facts,
      });
      if (moved.count !== 1)
        throw new Error(`dispute ${held.id} changed while it was being applied`);
      // More evidence is wanted, by a new date.
      if (held.status === "UNDER_REVIEW" && status === "OPEN") {
        const row = await tx.paymentDispute.findUniqueOrThrow({ where: { id: held.id } });
        await notifyStaff(tx, openedNotice(row));
      }
    }
    return { dispute: held, after: await settle(tx, held.id) };
  }, DISPUTE_TX_OPTIONS);

  await runAfterCommit(dispute, after);
  return { ok: true };
}

/**
 * Sweeper: gives disputes their payment when it was recorded after them, and reverses the losses that
 * had to wait for a refund in flight, and cancels mandates that Razorpay has not confirmed. Each is one transaction, and one that fails does not stop the rest.
 */
export async function sweepDisputes() {
  const mode = getPaymentProvider().mode();
  if (!mode) return { linked: 0, decided: 0, mandatesCancelled: 0 };
  const waiting = await db.paymentDispute.findMany({
    where: {
      mode,
      OR: [{ paymentId: null }, { status: "LOST", settledAt: null, staffReason: null }],
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const tally = { linked: 0, decided: 0, mandatesCancelled: 0 };
  const failures = createRunReporter("dispute-sweep");
  for (const dispute of waiting) {
    try {
      const after = await db.$transaction(async (tx) => {
        const paymentId = await lockPayment(tx, {
          providerPaymentRef: dispute.providerPaymentRef,
          mode,
        });
        if (!paymentId) return null;
        if (!dispute.paymentId && (await linkPayment(tx, dispute, paymentId))) tally.linked += 1;
        return settle(tx, dispute.id);
      }, DISPUTE_TX_OPTIONS);
      if (after?.report) tally.decided += 1;
      if (after) await runAfterCommit(dispute, after);
    } catch (err) {
      failures.add("dispute-failed", err, { disputeId: dispute.id });
    }
  }

  const tried = new Date(Date.now() - MANDATE_RETRY_MS);
  const mandates = await db.paymentDispute.findMany({
    where: { mode, mandateToCancel: { not: null }, updatedAt: { lt: tried } },
    orderBy: { updatedAt: "asc" },
    take: 10,
  });
  for (const dispute of mandates) {
    // Claimed before trying, so one that always fails is tried hourly and not on every sweep.
    const claimed = await db.paymentDispute.updateMany({
      where: { id: dispute.id, updatedAt: dispute.updatedAt },
      data: { updatedAt: new Date() },
    });
    if (claimed.count !== 1) continue;
    if (await cancelMandate(dispute.id, dispute.mandateToCancel!)) tally.mandatesCancelled += 1;
  }
  failures.flush();
  return tally;
}

/** Daily: disputes that still need an answer, one reminder a day each until the date has passed by a day. */
export async function remindAboutDisputes(now = new Date()) {
  const due = await db.paymentDispute.findMany({
    where: {
      status: "OPEN",
      respondBy: {
        gt: new Date(now.getTime() - 86_400_000),
        lte: new Date(now.getTime() + REMIND_BEFORE_MS),
      },
    },
    orderBy: { respondBy: "asc" },
  });
  let disputeRemindersSent = 0;
  for (const dispute of due) {
    disputeRemindersSent += await notifyStaffDaily(
      {
        category: "BILLING",
        title: `Answer dispute ${dispute.providerDisputeRef}`,
        body: `${describe(dispute)} ${dispute.respondBy! < now ? "The reply was due" : "Reply"} by ${formatIstDateTime(dispute.respondBy!)}, in the Razorpay dashboard. Without a reply the bank decides without our side.`,
        actionUrl: "/admin/disputes",
      },
      now,
    );
  }
  return { disputeRemindersSent };
}

async function linkPayment(tx: Tx, dispute: { id: string }, paymentId: string) {
  const { count } = await tx.paymentDispute.updateMany({
    where: { id: dispute.id, paymentId: null },
    data: { paymentId, staffReason: null },
  });
  return count === 1;
}

/**
 * What a decided dispute does to the books. Won: nothing, the hold ends with the status. Closed: staff
 * decide, because Razorpay closes a fraud dispute both when it accepts the merchant's details and when the
 * merchant refunded the customer, and does not say which. Lost: the sale is reversed. The caller holds the
 * payment's lock.
 */
async function settle(tx: Tx, disputeId: string): Promise<AfterCommit> {
  const dispute = await tx.paymentDispute.findUniqueOrThrow({
    where: { id: disputeId },
    include: { payment: true },
  });
  const { payment } = dispute;
  if (!payment || dispute.staffReason || dispute.settledAt || !isFinalDispute(dispute.status)) {
    return {};
  }
  if (dispute.status === "CLOSED") {
    return { report: await stopForStaff(tx, disputeId, "CLOSED_WITHOUT_RESULT") };
  }
  if (dispute.status === "WON") {
    // Razorpay takes money only for a lost dispute.
    if (dispute.amountDeductedMinor > 0n) {
      return { report: await stopForStaff(tx, disputeId, "AMOUNT_DIFFERS") };
    }
    await notifyStaff(tx, {
      category: "BILLING",
      title: "Dispute won",
      body: `${describe(dispute)} The hold on refunds and the studio's payout is off.`,
      actionUrl: "/admin/disputes",
    });
    return {};
  }
  if (payment.orgLicenseId) return { report: await stopForStaff(tx, disputeId, "LICENSE_PAYMENT") };

  // Its money may be leaving right now. The refund sweep finds out, and then this runs again.
  const inFlight = await tx.refund.count({
    where: { paymentId: payment.id, status: "PROCESSING" },
  });
  if (inFlight > 0) return {};

  const left = await saleLeftOn(tx, payment);
  if (
    dispute.currency !== payment.currency ||
    !isAllThatWasLeft(dispute.amountDeductedMinor, left)
  ) {
    return { report: await stopForStaff(tx, disputeId, "AMOUNT_DIFFERS") };
  }
  return reverseSale(tx, dispute, payment, dispute.amountDeductedMinor, left.sold);
}

/**
 * Reverses all that was left of a payment, once: the claim on `settledAt` and every reversal are one
 * transaction. Reached by a lost dispute and by staff who found that the customer has the money. The caller
 * holds the payment's lock and has checked that `amountMinor` is all that was left.
 */
export async function reverseSale(
  tx: Tx,
  dispute: PaymentDispute,
  payment: Payment,
  amountMinor: bigint,
  sold: SoldItem[],
): Promise<AfterCommit> {
  const claimed = await tx.paymentDispute.updateMany({
    where: { id: dispute.id, status: dispute.status, settledAt: null },
    data: { settledAt: new Date(), settledMinor: amountMinor },
  });
  if (claimed.count !== 1) return {};

  // The customer has the money, so an open request must not pay them again.
  await tx.refund.updateMany({
    where: { paymentId: payment.id, status: { in: ["REQUESTED", "APPROVED"] } },
    data: {
      status: "REJECTED",
      decidedAt: new Date(),
      note: "This payment has already been returned to you after a dispute.",
    },
  });
  await tx.refund.updateMany({
    where: { paymentId: payment.id, ...OWED_REFUND_WHERE },
    data: { failureClosedAt: new Date() },
  });

  let mandateToCancel: string | undefined;
  let done = "Nothing had been given for this payment, so there was no sale to reverse.";
  if (payment.subscriptionId) {
    const ended = await reverseSubscriptionCharge(tx, dispute, payment, payment.subscriptionId);
    done = "The membership charge has been reversed in the books.";
    if (ended) done += " The membership it paid for has ended.";
    if (ended?.mandate) {
      mandateToCancel = ended.mandate;
      await tx.paymentDispute.updateMany({
        where: { id: dispute.id },
        data: { mandateToCancel },
      });
      done += ` Its mandate ${mandateToCancel} is being cancelled at Razorpay. If the Disputes page still shows it tomorrow, cancel it in the Razorpay dashboard, or it will charge again.`;
    }
  } else if (payment.orderId && sold.length > 0) {
    const { runDecided } = await reverseOrder(tx, dispute, payment, payment.orderId, sold);
    done = "The sale has been reversed in the books and what it opened has ended.";
    if (runDecided) done += " A project in it already had its verdict, so its result stands.";
  }

  await notifyStaff(tx, {
    category: "BILLING",
    title: dispute.status === "LOST" ? "Dispute lost" : "Dispute settled",
    body: `${describe(dispute)} ${done}`,
    actionUrl: "/admin/disputes",
  });
  return { report: "payment dispute settled: the customer has the money", mandateToCancel };
}

/** Reverses every item still sold on the order. A seller already paid for one goes below zero. */
async function reverseOrder(
  tx: Tx,
  dispute: PaymentDispute,
  payment: Payment,
  orderId: string,
  sold: SoldItem[],
) {
  let runDecided = false;
  for (const { item, sale } of sold) {
    const { runAlreadyDecided } = await reverseOrderItem(tx, item, sale, {
      kind: "CHARGEBACK",
      idempotencyKey: ledgerKeys.disputeLost(dispute.id, item.id),
      currency: payment.currency,
      paymentId: payment.id,
      disputeId: dispute.id,
      memo: `Dispute: ${item.titleSnapshot}`,
    });
    runDecided ||= runAlreadyDecided;
  }
  await restateOrder(tx, orderId);
  await issueCreditNote(tx, {
    original: { orderId },
    paymentId: payment.id,
    cause: { disputeId: dispute.id },
    currency: payment.currency,
    lines: sold.map(({ item, sale }) => itemLine(item, sale)),
  });
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { userId: true, orderNo: true },
  });
  await tx.notification.create({
    data: {
      userId: order.userId,
      category: "ORDER",
      title: "Your payment was returned to you",
      body: `Your payment for order #${order.orderNo} was returned to you after a dispute, so what it paid for has ended.`,
      actionUrl: "/learn/orders",
    },
  });
  return { runDecided };
}

/**
 * Reverses one subscription charge. Only the newest charge pays for the period the member is in, so only
 * its loss ends the membership; an older one paid for a period that is over. Returns the mandate to
 * cancel at Razorpay when the membership ended here, and null when it did not.
 */
async function reverseSubscriptionCharge(
  tx: Tx,
  dispute: PaymentDispute,
  payment: Payment,
  subscriptionId: string,
): Promise<{ mandate: string | null } | null> {
  await postLedgerTransaction(tx, {
    kind: "CHARGEBACK",
    idempotencyKey: ledgerKeys.disputeLost(dispute.id, payment.id),
    currency: payment.currency,
    // What was posted then, not what today's GST rate would post.
    lines: reverseLines(await postedPlatformLines(tx, ledgerKeys.subscriptionSale(payment.id))),
    paymentId: payment.id,
    subscriptionId,
    disputeId: dispute.id,
    memo: "Dispute: subscription charge",
  });
  await issueCreditNote(tx, {
    original: { paymentId: payment.id },
    paymentId: payment.id,
    cause: { disputeId: dispute.id },
    currency: payment.currency,
  });

  const newer = await tx.payment.count({
    where: {
      subscriptionId,
      status: "CAPTURED",
      id: { not: payment.id },
      capturedAt: { gt: payment.capturedAt ?? payment.createdAt },
    },
  });
  if (newer > 0) return null;
  const now = new Date();
  const [ended] = await tx.subscription.updateManyAndReturn({
    where: { id: subscriptionId, status: { notIn: ["CANCELLED", "EXPIRED"] } },
    data: { status: "CANCELLED", cancelledAt: now, endedAt: now },
    select: { userId: true, providerSubRef: true },
  });
  await revokeCourseAccess(tx, { subscriptionId }, "SUBSCRIPTION_ENDED");
  if (!ended) return null;
  if (ended.userId) {
    await tx.notification.create({
      data: {
        userId: ended.userId,
        category: "BILLING",
        title: "Your subscription has ended",
        body: "Your last membership payment was returned to you after a dispute, so your membership has ended. Your purchases are untouched.",
        actionUrl: "/billing",
      },
    });
  }
  return { mandate: ended.providerSubRef };
}

/** The lines of a posting that touches platform accounts only. */
async function postedPlatformLines(tx: Tx, idempotencyKey: string): Promise<LedgerLine[]> {
  const { entries } = await tx.ledgerTransaction.findUniqueOrThrow({
    where: { idempotencyKey },
    select: {
      entries: {
        select: {
          direction: true,
          amountMinor: true,
          account: { select: { ownerKind: true, kind: true } },
        },
      },
    },
  });
  return entries.map(({ direction, amountMinor, account }) => {
    if (account.ownerKind !== "PLATFORM") {
      throw new Error(`posting ${idempotencyKey} is not on platform accounts only`);
    }
    return {
      account: { owner: "PLATFORM", kind: account.kind } as LedgerAccountRef,
      direction,
      amountMinor,
    };
  });
}

const STAFF_REASON: Record<DisputeStaffReason, string> = {
  UNKNOWN_PAYMENT: "No payment of ours has this reference. Find it in the Razorpay dashboard.",
  AMOUNT_DIFFERS:
    "The bank did not take exactly what was left of the payment, so nothing was reversed. For a part of a payment there is no button: a developer has to correct the books.",
  LICENSE_PAYMENT:
    "It paid for an organisation's licence, so nothing was reversed and the licence is still open. A developer has to correct the books.",
  CLOSED_WITHOUT_RESULT:
    "Razorpay closed it without saying whether the customer got the money back. Find out, then record it here.",
  CHANGED_AFTER_DECISION:
    "Razorpay sent a different result after the dispute was decided, so nothing more was changed.",
};

/** What staff are told about each reason, on the notice and on the admin page. */
export const disputeStaffText = (reason: DisputeStaffReason) => STAFF_REASON[reason];

/** Leaves the books alone, keeps the hold on and says why. Returns the report for Sentry. */
async function stopForStaff(tx: Tx, disputeId: string, staffReason: DisputeStaffReason) {
  await tx.paymentDispute.updateMany({
    where: { id: disputeId, staffReason: null },
    data: { staffReason },
  });
  if (staffReason === "CHANGED_AFTER_DECISION") {
    // Something new since staff decided, so the hold comes back, unless the sale is reversed already and
    // there is nothing left to hold. The audit log keeps the earlier decision.
    await tx.paymentDispute.updateMany({
      where: { id: disputeId, settledAt: null, paymentId: { not: null } },
      data: {
        staffReason,
        staffDecision: null,
        staffDecidedAt: null,
        staffDecidedById: null,
        staffNote: null,
      },
    });
  }
  const dispute = await tx.paymentDispute.findUniqueOrThrow({ where: { id: disputeId } });
  await notifyStaff(tx, {
    category: "BILLING",
    title: "A dispute needs a person",
    body: `${describe(dispute)} ${STAFF_REASON[staffReason]}${dispute.settledAt ? "" : " Refunds and the studio's payout for it stay on hold."}`,
    actionUrl: "/admin/disputes",
  });
  return `payment dispute needs a person: ${staffReason}`;
}

/** For the refund sweep: a loss of part of a payment, whose approved refund cannot go out. */
export async function stopLostDisputeForStaff(disputeId: string) {
  const report = await db.$transaction(async (tx) => {
    const untold = await tx.paymentDispute.count({
      where: { id: disputeId, status: "LOST", settledAt: null, staffReason: null },
    });
    return untold > 0 ? stopForStaff(tx, disputeId, "AMOUNT_DIFFERS") : undefined;
  });
  await runAfterCommit({ id: disputeId }, { report });
}

type Described = Pick<PaymentDispute, "providerDisputeRef" | "amountMinor" | "currency" | "reason">;

const describe = (d: Described) =>
  `Dispute ${d.providerDisputeRef} for ${formatMoney(d.amountMinor, d.currency)}${d.reason ? ` (${d.reason})` : ""}.`;

function openedNotice(d: Described & Pick<PaymentDispute, "respondBy" | "staffReason">) {
  const deadline = d.respondBy
    ? `Reply by ${formatIstDateTime(d.respondBy)}, in the Razorpay dashboard.`
    : "Razorpay gave no reply date; check its dashboard today.";
  return {
    category: "BILLING" as const,
    title: "A customer's bank disputed a payment",
    body: [describe(d), deadline, d.staffReason ? STAFF_REASON[d.staffReason] : null]
      .filter(Boolean)
      .join(" "),
    actionUrl: "/admin/disputes",
  };
}

export async function runAfterCommit(dispute: { id: string }, after: AfterCommit) {
  if (after.report) {
    Sentry.captureMessage(after.report, {
      level: "error",
      tags: { area: "dispute" },
      extra: { disputeId: dispute.id, where: "/admin/disputes" },
    });
  }
  if (after.mandateToCancel) await cancelMandate(dispute.id, after.mandateToCancel);
}

/**
 * Cancels the mandate of a membership that ended here. Outside any transaction, and safe to repeat: the
 * reference stays on the dispute until Razorpay confirms, so a crash or a failure is picked up by a repeat
 * of the event or by the sweep. Staff were told when the membership ended.
 */
async function cancelMandate(disputeId: string, providerSubRef: string): Promise<boolean> {
  try {
    try {
      await cancelRazorpaySubscription(providerSubRef, false);
    } catch (err) {
      // Cancelling twice may be refused, so what counts is whether it can still charge.
      const { status } = await fetchRazorpaySubscription(providerSubRef);
      if (!["cancelled", "completed", "expired"].includes(status)) throw err;
    }
    await db.paymentDispute.updateMany({
      where: { id: disputeId, mandateToCancel: providerSubRef },
      data: { mandateToCancel: null },
    });
    return true;
  } catch (err) {
    captureExceptionThrottled(`dispute:mandate:${disputeId}`, err, {
      level: "error",
      tags: { area: "dispute" },
      extra: { disputeId, note: "tried again hourly; cancel it in the Razorpay dashboard" },
    });
    return false;
  }
}
