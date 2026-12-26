import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { AppealStatus, ProjectInstanceStatus, ReviewDecision } from "@/generated/prisma/enums";
import { formatIstDate } from "@/lib/ist";
import { DAY_MS } from "@/lib/learning/project-runs";
import { currentVerdictWhere } from "@/lib/learning/verdict";

/**
 * An appeal asks for the same work to be marked once more by a different mentor. The student asks,
 * staff decide. Accepting one is staff allowing an extra review (`extraReviews`), so it adds no price,
 * refund or fee rule. The new verdict supersedes the one appealed and cannot be appealed itself.
 */

/** How long after a FAIL a student can appeal it. */
export const APPEAL_WINDOW_DAYS = 14;

export const APPEAL_REQUESTED = "project.appeal.requested";
export const APPEAL_DECIDED = "project.appeal.decided";

/** What the rules below read of the current verdict. */
export const appealableVerdictSelect = {
  id: true,
  decision: true,
  completedAt: true,
  reviewerId: true,
  appeal: { select: { id: true, status: true, decisionNote: true } },
  supersedesReview: { select: { appeal: { select: { status: true } } } },
} satisfies Prisma.ProjectReviewSelect;

export type AppealableVerdict = {
  decision: ReviewDecision | null;
  completedAt: Date | null;
  appeal: { status: AppealStatus } | null;
  supersedesReview: { appeal: { status: AppealStatus } | null } | null;
};

export const appealDeadline = (completedAt: Date) =>
  new Date(completedAt.getTime() + APPEAL_WINDOW_DAYS * DAY_MS);

/** Why the student cannot appeal now, or null. The page and the action both ask it. */
export function appealBlocker(
  run: { status: ProjectInstanceStatus },
  verdict: AppealableVerdict | null,
  now: Date,
): string | null {
  if (run.status !== "FAILED" || verdict?.decision !== "FAIL" || !verdict.completedAt) {
    return "Only a project that did not pass its final marking can be appealed.";
  }
  if (verdict.appeal) return "You have already appealed this final marking.";
  if (verdict.supersedesReview?.appeal?.status === "ACCEPTED") {
    return "This is the result of an appeal, so it is final.";
  }
  const deadline = appealDeadline(verdict.completedAt);
  if (now > deadline) return `The time to appeal ended on ${formatIstDate(deadline)}.`;
  return null;
}

/** The steps a mentor reviews that were never handed in. While there is one, the work cannot pass as it is. */
export const neverHandedIn = (
  steps: Array<{ title: string; isReviewCheckpoint: boolean; latest: object | null }>,
) => steps.filter((s) => s.isReviewCheckpoint && !s.latest).map((s) => s.title);

/** Said to the student in place of an appeal that could only end in another FAIL. */
export const neverHandedInMessage = (titles: string[]) =>
  `These steps were never handed in, so marking the work again can't help: ${titles.join(", ")}. Contact support: our team can allow one more review, so that you can finish them.`;

/** The verdict of a run that counts now, with its appeal. */
export const loadVerdict = (
  tx: Pick<Prisma.TransactionClient, "projectReview">,
  projectInstanceId: string,
) =>
  tx.projectReview.findFirst({
    where: { projectInstanceId, ...currentVerdictWhere("MENTOR_FINAL") },
    select: appealableVerdictSelect,
  });

/**
 * The accepted appeal whose new marking is still to come, or null. Once the new verdict exists, the
 * appealed one is no longer current. Read it under the run's lock to act on it.
 */
export async function appealBeingMarked(
  tx: Pick<Prisma.TransactionClient, "projectReview">,
  projectInstanceId: string,
): Promise<{ firstReviewerId: string | null } | null> {
  const verdict = await loadVerdict(tx, projectInstanceId);
  return verdict?.appeal?.status === "ACCEPTED" ? { firstReviewerId: verdict.reviewerId } : null;
}
