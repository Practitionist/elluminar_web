import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { MilestoneSubmissionStatus } from "@/generated/prisma/enums";

/**
 * How many times a mentor reviews one milestone within the price. Every submission is a review the
 * platform pays for, so this is the cost limit of a run. It is the only place to change it: the
 * submit rule, the pages and the lowest price of a project (`project-price-floor.ts`) all read it.
 */
export const REVIEW_ATTEMPTS_PER_MILESTONE = 2;

/**
 * The audit action by which staff allow one more attempt. The audit row is the grant itself: it names
 * the submission that used the last attempt, commits under the run's lock and, like every audit row,
 * can never be changed or deleted.
 */
export const REVIEW_ROUND_GRANTED = "project.review_round.granted";

export type Attempt = { id: string; attemptNo: number; status: MilestoneSubmissionStatus };

export type ReviewRounds = {
  used: number;
  allowed: number;
  /** The last attempt was sent back and none is left: only staff can allow another. */
  exhausted: boolean;
};

/**
 * Where one milestone of a run stands. Attempts are counted on the run, so a new mentor does not start
 * the count again. `attempts` are that milestone's submissions, `granted` the ids staff granted on.
 */
export function reviewRounds(attempts: Attempt[], granted: ReadonlySet<string>): ReviewRounds {
  const last = attempts.reduce<Attempt | null>(
    (a, b) => (a && a.attemptNo > b.attemptNo ? a : b),
    null,
  );
  const used = last?.attemptNo ?? 0;
  const allowed = REVIEW_ATTEMPTS_PER_MILESTONE + attempts.filter((a) => granted.has(a.id)).length;
  return { used, allowed, exhausted: last?.status === "CHANGES_REQUESTED" && used >= allowed };
}

/** Which of these submissions staff granted another attempt on. Read it under the run's lock to act on it. */
export async function grantedReviewRounds(
  tx: Pick<Prisma.TransactionClient, "auditLog">,
  submissionIds: string[],
): Promise<Set<string>> {
  if (submissionIds.length === 0) return new Set();
  const rows = await tx.auditLog.findMany({
    where: {
      entityType: "MilestoneSubmission",
      entityId: { in: submissionIds },
      action: REVIEW_ROUND_GRANTED,
    },
    select: { entityId: true },
  });
  return new Set(rows.map((r) => r.entityId));
}
