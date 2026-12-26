import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { ProjectTier } from "@/generated/prisma/enums";
import { type MentorFeeSnapshot, mentorFeeSnapshot } from "@/lib/commerce/mentor-fees";
import { REVIEW_ATTEMPTS_PER_MILESTONE } from "@/lib/learning/review-rounds";
import { captureExceptionThrottled } from "@/lib/observability/throttled-capture";

/**
 * The lowest price of a project. A mentor is paid per completed review whatever the learner paid, so a
 * project sold for less than its reviews can cost loses money on every sale.
 */

type Tx = Pick<Prisma.TransactionClient, "milestone" | "mentorFeeRate">;

/**
 * The most a run can earn its mentor within the price: every milestone reviewed as often as allowed,
 * the final verdict, and the defense if there is one. Every milestone counts, not only the
 * checkpoints, because handing in any of them opens a paid review.
 */
export function mentorFeeBudgetMinor(
  fees: Pick<MentorFeeSnapshot, "checkpointFeeMinor" | "finalFeeMinor" | "defenseFeeMinor">,
  milestones: number,
): bigint {
  return (
    fees.checkpointFeeMinor * BigInt(milestones * REVIEW_ATTEMPTS_PER_MILESTONE) +
    fees.finalFeeMinor +
    (fees.defenseFeeMinor ?? 0n)
  );
}

export type PriceFloorBlock = "too-low" | "no-rates";

/**
 * Why a project cannot be sold for `netMinor` (what is left after every discount, without GST), or
 * null. With no usable fee rate the cost is unknown, so nothing is sold and staff are alerted.
 */
export async function projectNetBlocker(
  tx: Tx,
  project: { id: string; tier: ProjectTier; defenseRequired: boolean },
  netMinor: bigint,
): Promise<PriceFloorBlock | null> {
  const [milestones, rates] = await Promise.all([
    tx.milestone.count({ where: { projectId: project.id } }),
    tx.mentorFeeRate.findMany({ where: { tier: project.tier } }),
  ]);
  let fees: MentorFeeSnapshot;
  try {
    fees = mentorFeeSnapshot(project, rates);
  } catch (err) {
    captureExceptionThrottled(`mentor-fee-rates:${project.tier}`, err, {
      level: "error",
      tags: { area: "pricing" },
      extra: { tier: project.tier, note: "these projects cannot be sold until the rates are set" },
    });
    return "no-rates";
  }
  return netMinor < mentorFeeBudgetMinor(fees, milestones) ? "too-low" : null;
}

/** What a buyer reads. It says nothing about fees, and neither does the seller's message. */
export const PROJECT_PRICE_REFUSED = "This project can't be bought at this price at the moment.";
export const PROJECT_COUPON_REFUSED = "This project can't be bought with that coupon.";

/** What the seller reads when they set a price. */
export const PRICE_FLOOR_SELLER_MESSAGE: Record<PriceFloorBlock, string> = {
  "too-low":
    "That price is too low for this project. It has to cover the mentor reviews that come with it, after any tax. Set a higher price.",
  "no-rates": "Prices for this kind of project can't be set yet. Our team has been told.",
};
