import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { ProjectReviewKind, ProjectTier } from "@/generated/prisma/enums";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, mentorFeeRecipe } from "@/lib/commerce/ledger-recipes";

/**
 * Mentor pay: a fixed fee for each completed review, whatever the verdict, paid by the platform.
 * The rates are `MentorFeeRate` rows; assigning a mentor copies them onto the assignment, and each
 * completed review posts its fee once. A run with no sale behind it (a licence, a programme) pays
 * the same.
 */

type Tx = Prisma.TransactionClient;

export type PaidReviewKind = Exclude<ProjectReviewKind, "AI_FIRST_PASS">;

export type MentorFeeSnapshot = {
  checkpointFeeMinor: bigint;
  finalFeeMinor: bigint;
  defenseFeeMinor: bigint;
  feeCurrency: string;
};

const FEE_FIELDS = {
  MENTOR_CHECKPOINT: "checkpointFeeMinor",
  MENTOR_FINAL: "finalFeeMinor",
  DEFENSE: "defenseFeeMinor",
} as const satisfies Record<PaidReviewKind, keyof MentorFeeSnapshot>;

/** A rate is not set. Assigning stops here: a mentor is never put to work for an unknown fee. */
export class MentorFeeRateMissingError extends Error {
  constructor(
    readonly tier: ProjectTier,
    readonly missing: string[],
  ) {
    super(`No mentor fee is set for ${tier} projects: ${missing.join(", ")}`);
    this.name = "MentorFeeRateMissingError";
  }
}

/** The fees a new assignment on this tier carries. Throws unless every kind has a rate, in one currency. */
export function mentorFeeSnapshot(
  tier: ProjectTier,
  rates: Array<{ reviewKind: ProjectReviewKind; amountMinor: bigint; currency: string }>,
): MentorFeeSnapshot {
  const missing: string[] = [];
  const fees: Partial<Record<keyof MentorFeeSnapshot, bigint>> = {};
  for (const [kind, field] of Object.entries(FEE_FIELDS)) {
    const rate = rates.find((r) => r.reviewKind === kind);
    if (!rate || rate.amountMinor <= 0n) missing.push(kind);
    else fees[field] = rate.amountMinor;
  }
  if (missing.length > 0) throw new MentorFeeRateMissingError(tier, missing);
  const currencies = new Set(rates.map((r) => r.currency));
  if (currencies.size !== 1) {
    throw new Error(`mentor fees for ${tier} projects are in more than one currency`);
  }
  return { ...(fees as Omit<MentorFeeSnapshot, "feeCurrency">), feeCurrency: rates[0]!.currency };
}

export async function loadMentorFeeSnapshot(tx: Tx, tier: ProjectTier): Promise<MentorFeeSnapshot> {
  return mentorFeeSnapshot(
    tier,
    await tx.mentorFeeRate.findMany({ where: { tier, reviewKind: { not: "AI_FIRST_PASS" } } }),
  );
}

/** What one completed review of this kind earns under an assignment. */
export function feeForReview(assignment: MentorFeeSnapshot, kind: PaidReviewKind): bigint {
  return assignment[FEE_FIELDS[kind]];
}

/** Posts a completed review's fee, in the transaction that completes it. A repeat posts nothing. */
export async function postMentorFee(
  tx: Tx,
  input: {
    review: { id: string; kind: PaidReviewKind; projectInstanceId: string };
    assignment: MentorFeeSnapshot & { mentorProfileId: string };
    projectTitle: string;
    createdById: string;
  },
) {
  const { review, assignment } = input;
  return postLedgerTransaction(tx, {
    kind: "MENTOR_FEE",
    idempotencyKey: ledgerKeys.mentorFee(review.id),
    currency: assignment.feeCurrency,
    lines: mentorFeeRecipe({
      amountMinor: feeForReview(assignment, review.kind),
      mentorProfileId: assignment.mentorProfileId,
    }),
    projectReviewId: review.id,
    projectInstanceId: review.projectInstanceId,
    createdById: input.createdById,
    memo: `Mentor fee: ${input.projectTitle}`,
  });
}
