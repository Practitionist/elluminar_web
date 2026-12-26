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

/**
 * Whether a lost dispute took exactly what was left of the payment, so the whole sale can be reversed.
 * Less is a partial dispute and more means the customer was paid twice; which items either is for, only a
 * person can say. Zero means that Razorpay reports no money as taken.
 */
export function tookWhatWasLeft(input: {
  paidMinor: bigint;
  alreadyReturnedMinor: bigint;
  deductedMinor: bigint;
}): boolean {
  return (
    input.deductedMinor > 0n && input.deductedMinor === input.paidMinor - input.alreadyReturnedMinor
  );
}
