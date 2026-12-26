import type { DisputeStatus } from "@/generated/prisma/enums";

/** How a Razorpay dispute moves, as pure rules. Applying them is `disputes.ts`. */

/** The event's name decides the status: Razorpay sends "action required" with an open dispute inside. */
export const DISPUTE_STATUS_BY_EVENT: Record<string, DisputeStatus> = {
  "payment.dispute.created": "OPEN",
  "payment.dispute.action_required": "OPEN",
  "payment.dispute.under_review": "UNDER_REVIEW",
  "payment.dispute.won": "WON",
  "payment.dispute.lost": "LOST",
  "payment.dispute.closed": "CLOSED",
};

export const isFinalDispute = (status: DisputeStatus) =>
  status === "WON" || status === "LOST" || status === "CLOSED";

/**
 * What an event does to a dispute we already hold. Events arrive twice, late and out of order, so only
 * a newer one moves an undecided dispute, and a decision always does. Nothing moves a decided one: a
 * newer event that disagrees with it (a won chargeback challenged again, say) goes to staff.
 */
export function disputeStep(
  held: { status: DisputeStatus; phase: string | null; lastEventAt: Date },
  event: { status: DisputeStatus; phase: string | null; at: Date | null },
): "apply" | "ignore" | "contradicts" {
  if (!isFinalDispute(held.status)) {
    if (isFinalDispute(event.status)) return "apply";
    return event.at === null || event.at >= held.lastEventAt ? "apply" : "ignore";
  }
  if (event.status === held.status && event.phase === held.phase) return "ignore";
  const newer = event.at === null ? isFinalDispute(event.status) : event.at > held.lastEventAt;
  return newer ? "contradicts" : "ignore";
}

/** What is left of a payment and what is still sold on it, read under the payment's lock. */
export type SaleLeft = {
  /** Paid, less what refunds and earlier disputes gave back. */
  leftMinor: bigint;
  /** The total of what is still sold, a half refunded item with its other half. Null when the payment has none: nothing was given for it. */
  soldMinor: bigint | null;
};

/**
 * Whether `amountMinor` is exactly what was left of the payment, so the whole sale can be reversed. Less is
 * a partial dispute and more means that the customer was paid twice; which items either is for, only a
 * person can say. Zero means that nothing was taken.
 */
export function isAllThatWasLeft(amountMinor: bigint, sale: SaleLeft): boolean {
  return (
    amountMinor > 0n &&
    amountMinor === sale.leftMinor &&
    (sale.soldMinor === null || sale.soldMinor === amountMinor)
  );
}

/**
 * What staff may settle about a dispute that was stopped for them, each null when it is allowed and
 * otherwise the reason it is not. A part of a payment is never settled here: the books would need a
 * correction that only a developer can post.
 */
export function staffChoices(
  dispute: { amountMinor: bigint; amountDeductedMinor: bigint },
  sale: SaleLeft,
  facts: {
    forLicense: boolean;
    sameCurrency: boolean;
    /** Why an approved refund of the payment stands in the way of a reversal, or null. */
    refundBlocker: string | null;
    /** What Razorpay says is refunded on the payment, or null when it could not be asked. */
    providerRefundedMinor: bigint | null;
    /** What our finished refunds of it add up to. */
    ourRefundedMinor: bigint;
  },
): { kept: string | null; returned: string | null } {
  const { amountMinor, amountDeductedMinor } = dispute;
  const kept =
    amountDeductedMinor > 0n
      ? "Razorpay reported that the bank took money for this dispute."
      : facts.providerRefundedMinor !== null && facts.providerRefundedMinor > facts.ourRefundedMinor
        ? "Razorpay shows more refunded on this payment than our books do, so the customer did get money back."
        : null;
  const returned = facts.refundBlocker
    ? facts.refundBlocker
    : facts.forLicense
      ? "It paid for an organisation's licence. A developer has to correct the books."
      : !facts.sameCurrency ||
          (amountDeductedMinor > 0n && amountDeductedMinor !== amountMinor) ||
          !isAllThatWasLeft(amountMinor, sale)
        ? "The disputed amount is not exactly what was left of the payment. A developer has to correct the books."
        : null;
  return { kept, returned };
}
