import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { ProjectTier } from "@/generated/prisma/enums";
import { type MentorFeeSnapshot, mentorFeeSnapshot } from "@/lib/commerce/mentor-fees";
import { DEFENSES_INCLUDED } from "@/lib/learning/defense";
import { stepReviewsOf } from "@/lib/learning/project-content";
import { captureExceptionThrottled } from "@/lib/observability/throttled-capture";

/**
 * The lowest price of a project. A mentor is paid per completed review whatever the learner paid, so a
 * project sold for less than its reviews can cost loses money on every sale.
 */

type Tx = Pick<Prisma.TransactionClient, "mentorFeeRate">;

/**
 * The most a run can earn its mentor within the price: every included review, the last of which is the
 * final marking, and the defense if there is one, held twice. Steps the student checks alone cost nothing.
 */
export function mentorFeeBudgetMinor(
  fees: Pick<MentorFeeSnapshot, "checkpointFeeMinor" | "finalFeeMinor" | "defenseFeeMinor">,
  includedReviews: number,
): bigint {
  return (
    fees.checkpointFeeMinor * BigInt(stepReviewsOf(includedReviews)) +
    fees.finalFeeMinor +
    (fees.defenseFeeMinor ?? 0n) * BigInt(DEFENSES_INCLUDED)
  );
}

export type PriceFloorBlock = "too-low" | "no-rates";

/**
 * Why this version of a project cannot be sold for `netMinor` (what is left after every discount, without GST), or
 * null. With no usable fee rate the cost is unknown, so nothing is sold and staff are alerted.
 */
export async function projectNetBlocker(
  tx: Tx,
  project: { tier: ProjectTier; defenseRequired: boolean },
  version: { includedReviews: number },
  netMinor: bigint,
): Promise<PriceFloorBlock | null> {
  const rates = await tx.mentorFeeRate.findMany({ where: { tier: project.tier } });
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
  return netMinor < mentorFeeBudgetMinor(fees, version.includedReviews) ? "too-low" : null;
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
