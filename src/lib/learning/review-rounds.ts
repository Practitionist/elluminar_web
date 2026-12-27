import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type {
  StepSubmissionStatus,
  ProjectReviewKind,
  ProjectReviewStatus,
} from "@/generated/prisma/enums";

/**
 * How a run spends its paid reviews. It has the `includedReviews` of its version, which never changes,
 * plus the `extraReviews` staff allowed. One is always kept for the final marking, so a student can
 * always be marked. The rest are for the steps a mentor reviews, each of which is sure of its first
 * review; what is spare can go to a second look at any of them. A defense is priced and paid apart.
 *
 * Every review is opened under the run's lock (`lockRun`), after counting the ones there are.
 */

/** The audit action by which staff allow one more review. `ProjectRun.extraReviews` counts them. */
export const REVIEW_ROUND_GRANTED = "project.review_round.granted";

const ATTEMPTS_PER_STEP = 20;

/**
 * How often one step can be handed in. Handing in is free of charge, so this only stops a run from
 * growing without end; every review staff allow gives as many again, so nobody is stuck.
 */
export const attemptsAllowed = (run: { extraReviews: number }) =>
  ATTEMPTS_PER_STEP * (1 + run.extraReviews);

export type RunStep = {
  id: string;
  title: string;
  /** A mentor reviews it. Otherwise the student ticks it off: no review, no fee, no wait. */
  isReviewCheckpoint: boolean;
  latest: { id: string; status: StepSubmissionStatus } | null;
};

type RunReview = {
  kind: ProjectReviewKind;
  status: ProjectReviewStatus;
  stepSubmission: { projectStepId: string } | null;
};

/**
 * Whether the student has done their part: approved by the mentor, ticked off, or handed in for the
 * final marking (SUBMITTED, with no review of its own).
 */
export const isStepDone = (step: Pick<RunStep, "latest">) =>
  step.latest?.status === "APPROVED" || step.latest?.status === "SUBMITTED";

/**
 * The steps the final marking is about: those a mentor reviews. It never waits for the ones the student checks
 * alone. A project needs a reviewed step to be approved; without one, all its steps count.
 */
export function stepsToMark<S extends Pick<RunStep, "isReviewCheckpoint">>(steps: S[]): S[] {
  const reviewed = steps.filter((s) => s.isReviewCheckpoint);
  return reviewed.length > 0 ? reviewed : steps;
}

/** Whether the mentor has everything they mark. The final marking is due from then on. */
export function readyForFinalMarking(
  steps: Array<Pick<RunStep, "isReviewCheckpoint" | "latest">>,
): boolean {
  const marked = stepsToMark(steps);
  return marked.length > 0 && marked.every(isStepDone);
}

/** Where a run stands with its paid reviews. A cancelled review was never paid, so it does not count. */
export function reviewPlan(run: {
  includedReviews: number;
  extraReviews: number;
  projectReviews: RunReview[];
  steps: Array<Pick<RunStep, "id" | "isReviewCheckpoint">>;
}) {
  const paid = run.projectReviews.filter(
    (r) =>
      (r.kind === "MENTOR_CHECKPOINT" || r.kind === "MENTOR_FINAL") && r.status !== "CANCELLED",
  );
  const allowed = run.includedReviews + run.extraReviews;
  const left = Math.max(0, allowed - paid.length);
  const leftForSteps = Math.max(0, left - 1);
  const seen = new Set(paid.map((r) => r.stepSubmission?.projectStepId));
  return {
    allowed,
    used: paid.length,
    left,
    leftForSteps,
    /** Whether work handed in at this step now gets a review, and not only the final marking. */
    canReview(stepId: string): boolean {
      const step = run.steps.find((s) => s.id === stepId);
      const firstReviewsOwed = run.steps.filter(
        (s) => s.isReviewCheckpoint && s.id !== stepId && !seen.has(s.id),
      ).length;
      return Boolean(step?.isReviewCheckpoint) && leftForSteps > firstReviewsOwed;
    },
  };
}

export type ReviewPlan = ReturnType<typeof reviewPlan>;

/** Steps whose work was sent back or handed in, and that get no more reviews of their own. */
export const stepsOutOfReviews = (steps: RunStep[], plan: ReviewPlan) =>
  steps.filter(
    (s) =>
      s.isReviewCheckpoint &&
      (s.latest?.status === "CHANGES_REQUESTED" || s.latest?.status === "SUBMITTED") &&
      !plan.canReview(s.id),
  );

/** The reviews `reviewPlan` counts. */
export const runReviewSelect = {
  kind: true,
  status: true,
  stepSubmission: { select: { projectStepId: true } },
} satisfies Prisma.ProjectReviewSelect;

/** What `reviewedWorkText` reads. */
export const reviewedWorkSelect = {
  stepSubmission: {
    select: { attemptNo: true, projectStep: { select: { title: true, position: true } } },
  },
} satisfies Prisma.ReviewedSubmissionSelect;

/** The steps of a run's own version, each with its latest hand-in. Read it under the run's lock to act on it. */
export async function loadRunSteps(
  tx: Pick<Prisma.TransactionClient, "projectStep">,
  run: { id: string; projectVersionId: string },
) {
  const steps = await tx.projectStep.findMany({
    where: { projectVersionId: run.projectVersionId },
    orderBy: { position: "asc" },
    include: {
      submissions: {
        where: { projectRunId: run.id },
        orderBy: { attemptNo: "desc" },
        take: 1,
        select: { id: true, status: true },
      },
    },
  });
  return steps.map(({ submissions, ...step }) => ({ ...step, latest: submissions[0] ?? null }));
}

/** `loadRunSteps` with the run's review plan. */
export async function loadRunProgress(
  tx: Pick<Prisma.TransactionClient, "projectStep" | "projectReview" | "projectVersion">,
  run: { id: string; projectVersionId: string; extraReviews: number },
) {
  const [{ includedReviews }, steps, projectReviews] = await Promise.all([
    tx.projectVersion.findUniqueOrThrow({
      where: { id: run.projectVersionId },
      select: { includedReviews: true },
    }),
    loadRunSteps(tx, run),
    tx.projectReview.findMany({ where: { projectRunId: run.id }, select: runReviewSelect }),
  ]);
  return { steps, plan: reviewPlan({ includedReviews, extraReviews: run.extraReviews, steps, projectReviews }) };
}
