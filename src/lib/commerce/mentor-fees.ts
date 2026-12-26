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
  /** Null when the run has no defense, so no defense review can be completed under it. */
  defenseFeeMinor: bigint | null;
  feeCurrency: string;
};

const FEE_FIELDS = {
  MENTOR_CHECKPOINT: "checkpointFeeMinor",
  MENTOR_FINAL: "finalFeeMinor",
  DEFENSE: "defenseFeeMinor",
} as const satisfies Record<PaidReviewKind, keyof MentorFeeSnapshot>;

/** A rate is not set. The caller stops: a mentor is never put to work, or left unpaid, for an unknown fee. */
export class MentorFeeRateMissingError extends Error {
  constructor(
    readonly tier: ProjectTier,
    readonly missing: string[],
  ) {
    super(`No mentor fee is set for ${tier} projects: ${missing.join(", ")}`);
    this.name = "MentorFeeRateMissingError";
  }
}

/** Sprints have no live defense; every other tier can, and a project can ask for one by itself. */
export function hasDefense(project: { tier: ProjectTier; defenseRequired: boolean }): boolean {
  return project.tier !== "SPRINT" || project.defenseRequired;
}

/**
 * The fees a new assignment on this project carries. Throws unless every kind of review the project
 * can have has a rate, all in one currency.
 */
export function mentorFeeSnapshot(
  project: { tier: ProjectTier; defenseRequired: boolean },
  rates: Array<{ reviewKind: ProjectReviewKind; amountMinor: bigint; currency: string }>,
): MentorFeeSnapshot {
  const rateOf = (kind: PaidReviewKind) =>
    rates.find((r) => r.reviewKind === kind && r.amountMinor > 0n);
  const checkpoint = rateOf("MENTOR_CHECKPOINT");
  const final = rateOf("MENTOR_FINAL");
  const withDefense = hasDefense(project);
  const defense = withDefense ? rateOf("DEFENSE") : undefined;
  if (!checkpoint || !final || (withDefense && !defense)) {
    throw new MentorFeeRateMissingError(project.tier, [
      ...(checkpoint ? [] : ["MENTOR_CHECKPOINT"]),
      ...(final ? [] : ["MENTOR_FINAL"]),
      ...(withDefense && !defense ? ["DEFENSE"] : []),
    ]);
  }
  const currencies = new Set([checkpoint, final, defense].flatMap((r) => r?.currency ?? []));
  if (currencies.size !== 1) {
    throw new Error(`mentor fees for ${project.tier} projects are in more than one currency`);
  }
  return {
    checkpointFeeMinor: checkpoint.amountMinor,
    finalFeeMinor: final.amountMinor,
    defenseFeeMinor: defense?.amountMinor ?? null,
    feeCurrency: checkpoint.currency,
  };
}

export async function loadMentorFeeSnapshot(
  tx: Tx,
  project: { tier: ProjectTier; defenseRequired: boolean },
): Promise<MentorFeeSnapshot> {
  return mentorFeeSnapshot(
    project,
    await tx.mentorFeeRate.findMany({ where: { tier: project.tier } }),
  );
}

/** What one completed review of this kind earns under an assignment. Throws rather than pay nothing. */
export function feeForReview(assignment: MentorFeeSnapshot, kind: PaidReviewKind): bigint {
  const fee = assignment[FEE_FIELDS[kind]];
  if (fee === null) throw new Error(`this assignment carries no fee for a ${kind} review`);
  return fee;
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
