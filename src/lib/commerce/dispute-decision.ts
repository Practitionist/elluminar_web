import "server-only";

import type { DisputeStaffDecision } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import { HOLDING_DISPUTE_WHERE, lockPayment, saleLeftOn } from "@/lib/commerce/dispute-hold";
import { staffChoices } from "@/lib/commerce/dispute-rules";
import { DISPUTE_TX_OPTIONS, reverseSale, runAfterCommit } from "@/lib/commerce/disputes";
import { db } from "@/lib/db";
import { getPaymentProvider } from "@/lib/payments";
import type { ProviderDisputeFacts } from "@/lib/payments/provider";

import type { Prisma } from "@/generated/prisma/client";

/**
 * How staff settle a dispute that was stopped for them. Their finding is stored in its own columns; the
 * status Razorpay gave is never changed. Every rule is checked again under the payment's lock.
 */

/** Stopped for staff, on a payment of ours, and not decided by them yet. */
const WAITING_FOR_STAFF = {
  ...HOLDING_DISPUTE_WHERE,
  staffReason: { not: null },
  settledAt: null,
  paymentId: { not: null },
  decidedAt: { not: null },
} satisfies Prisma.PaymentDisputeWhereInput;

type Reader = Pick<Prisma.TransactionClient, "paymentDispute" | "refund" | "orderItem">;

async function loadWaiting(tx: Reader, disputeId: string) {
  const dispute = await tx.paymentDispute.findFirst({
    where: { id: disputeId, ...WAITING_FOR_STAFF },
    include: { payment: true },
  });
  if (!dispute?.payment) return null;
  const { payment } = dispute;
  const [left, refundsInFlight] = await Promise.all([
    saleLeftOn(tx, payment),
    tx.refund.count({ where: { paymentId: payment.id, status: "PROCESSING" } }),
  ]);
  const choices = staffChoices(dispute, left, {
    forLicense: payment.orgLicenseId !== null,
    refundInFlight: refundsInFlight > 0,
    sameCurrency: dispute.currency === payment.currency,
  });
  return { dispute, payment, left, choices };
}

/** Razorpay's word on it today, or null when these keys are for the other account or it did not answer. */
async function askProvider(dispute: {
  mode: string;
  providerDisputeRef: string;
  providerPaymentRef: string;
}): Promise<ProviderDisputeFacts | null> {
  const provider = getPaymentProvider();
  if (provider.mode() !== dispute.mode) return null;
  return provider
    .fetchDisputeFacts(dispute)
    .catch((err: unknown) => (console.error("[dispute] provider facts", err), null));
}

const stillOpen = (facts: ProviderDisputeFacts | null) =>
  facts?.status === "open" || facts?.status === "under_review";

/** What staff see before they choose. */
export async function disputeForDecision(disputeId: string) {
  const waiting = await loadWaiting(db, disputeId);
  if (!waiting) return null;
  const { dispute, payment, left, choices } = waiting;
  return {
    amountMinor: dispute.amountMinor,
    currency: dispute.currency,
    paidMinor: payment.amountMinor,
    leftMinor: left.leftMinor,
    choices,
    provider: await askProvider(dispute),
  };
}

export type DecisionResult = { ok: true } | { ok: false; reason: string };

export async function decideDispute(input: {
  disputeId: string;
  decision: DisputeStaffDecision;
  note: string;
  staffUserId: string;
}): Promise<DecisionResult> {
  const named = await db.paymentDispute.findFirst({
    where: { id: input.disputeId, ...WAITING_FOR_STAFF },
  });
  if (!named?.paymentId) return { ok: false, reason: "Dispute not found or already settled." };
  // Asked before the transaction. No answer does not stop staff: they looked in the dashboard.
  if (stillOpen(await askProvider(named))) {
    return { ok: false, reason: "Razorpay says this dispute is still open. Wait for its result." };
  }

  const paymentId = named.paymentId;
  const result = await db.$transaction(async (tx) => {
    await lockPayment(tx, { id: paymentId });
    const waiting = await loadWaiting(tx, input.disputeId);
    if (!waiting) return { ok: false as const, reason: "Dispute not found or already settled." };
    const { dispute, payment, left, choices } = waiting;
    const refusal = input.decision === "MONEY_KEPT" ? choices.kept : choices.returned;
    if (refusal) return { ok: false as const, reason: refusal };

    const decided = await tx.paymentDispute.updateMany({
      where: { id: dispute.id, ...WAITING_FOR_STAFF, lastEventAt: dispute.lastEventAt },
      data: {
        staffDecision: input.decision,
        staffDecidedAt: new Date(),
        staffDecidedById: input.staffUserId,
        staffNote: input.note,
      },
    });
    if (decided.count !== 1) {
      return { ok: false as const, reason: "The dispute changed just now. Look at it again." };
    }
    const after =
      input.decision === "MONEY_RETURNED"
        ? await reverseSale(tx, dispute, payment, dispute.amountMinor, left.sold)
        : {};
    await writeAudit(tx, {
      actorUserId: input.staffUserId,
      actorKind: "ADMIN",
      action: "dispute.settled_by_staff",
      entityType: "PaymentDispute",
      entityId: dispute.id,
      changes: [
        { field: "staffDecision", after: input.decision },
        { field: "staffReason", before: dispute.staffReason },
        { field: "amountMinor", after: dispute.amountMinor.toString() },
        // Free text can name people and this log is permanent, so the words stay on the dispute.
        { field: "note", after: "IN_STAFF_NOTE" },
      ],
    });
    return { ok: true as const, after };
  }, DISPUTE_TX_OPTIONS);

  if (!result.ok) return result;
  await runAfterCommit({ id: input.disputeId }, result.after);
  return { ok: true };
}
