"use server";

import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { chatsChanged } from "@/lib/chat/sync";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import type { ProjectRunStatus } from "@/generated/prisma/enums";
import { postMentorFee } from "@/lib/commerce/mentor-fees";
import { issueProjectCredential } from "@/lib/credentials/issue";
import { formatIstDate } from "@/lib/ist";
import { appealBeingMarked } from "@/lib/learning/appeals";
import {
  addDays,
  dueDateMoved,
  giveDaysBack,
  lateNow,
  recordTimeGiven,
  reviewDueAt,
} from "@/lib/learning/due-dates";
import { markingGaps, overallScoreBps } from "@/lib/learning/marking";
import {
  failNotAllowedReason,
  hasOpenRefund,
  lockRun,
  OPEN_REVIEW_STATUSES,
  UNFINISHED_RUN_STATUSES,
  workNotOpenReason,
} from "@/lib/learning/project-runs";
import {
  attemptsAllowed,
  isStepDone,
  loadRunProgress,
  loadRunSteps,
  readyForFinalMarking,
  stepsToMark,
  type RunStep,
} from "@/lib/learning/review-rounds";
import { currentVerdictWhere } from "@/lib/learning/verdict";
import { MAX_SUBMISSION_FILES } from "@/lib/learning/uploads";
import { STORAGE_BUCKETS } from "@/lib/storage";
import { ActionError, authActionClient } from "@/lib/safe-action";
import { optionalHttpUrlSchema } from "@/lib/validation/url";

const TERMINAL_VERDICT_CONFLICT = "A final verdict has already been recorded for this project.";

/** As fulfilment's: the database is a network hop away, and the default 5s budget is too tight. */
const FINALIZE_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

const workNotSeen = (titles: string[]) =>
  `The student handed in new work after you opened this page: ${titles.join(", ")}. Read it on this page, then give the final marking again.`;

function isUniqueViolation(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/**
 * A student hands in a step. One that a mentor reviews opens a paid review while the run has one to
 * spend on it; after that the work waits for the final marking. Any other step is only ticked off.
 */
export const submitStep = authActionClient
  .inputSchema(
    z.object({
      projectRunId: z.uuid(),
      projectStepId: z.uuid(),
      notes: z.string().max(10000).optional(),
      repoUrl: optionalHttpUrlSchema,
      artifactUrl: optionalHttpUrlSchema,
      mediaAssetIds: z.array(z.uuid()).max(MAX_SUBMISSION_FILES).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const projectRun = await db.projectRun.findUnique({
      where: { id: parsedInput.projectRunId },
      include: { project: { include: { product: true } } },
    });
    if (!projectRun || projectRun.userId !== ctx.session.user.id) {
      throw new ActionError("Project not found.");
    }
    const notAccepting = "This project isn't accepting submissions right now.";
    // It has to be one of the steps this run started with, not one the author added since.
    const projectStep = await db.projectStep.findFirst({
      where: {
        id: parsedInput.projectStepId,
        projectVersionId: projectRun.projectVersionId,
      },
      select: { id: true, isReviewCheckpoint: true },
    });
    if (!projectStep) throw new ActionError("Step not found.");
    const selfCheck = !projectStep.isReviewCheckpoint;
    // A self-check waits for nobody, so a review of another step does not hold it up.
    const open: ProjectRunStatus[] = [
      "IN_PROGRESS",
      "CHANGES_REQUESTED",
      ...(selfCheck ? (["IN_REVIEW"] as const) : []),
    ];
    if (!open.includes(projectRun.status)) throw new ActionError(notAccepting);
    const mediaAssetIds = [...new Set(parsedInput.mediaAssetIds ?? [])];
    const hasFiles = mediaAssetIds.length > 0;
    if (
      !selfCheck &&
      !parsedInput.notes &&
      !parsedInput.repoUrl &&
      !parsedInput.artifactUrl &&
      !hasFiles
    ) {
      throw new ActionError("Attach your work before submitting.");
    }

    // Validate attachments before writing anything — same ownership, bucket and
    // READY checks as assignment submissions.
    if (hasFiles) {
      const assets = await db.mediaAsset.findMany({
        where: { id: { in: mediaAssetIds } },
        select: { id: true, uploadedById: true, bucket: true, status: true },
      });
      for (const id of mediaAssetIds) {
        const asset = assets.find((a) => a.id === id);
        if (
          !asset ||
          asset.uploadedById !== ctx.session.user.id ||
          asset.bucket !== STORAGE_BUCKETS.submissions
        ) {
          throw new ActionError("One of the attached files is invalid.");
        }
        if (asset.status !== "READY") {
          throw new ActionError("Finish uploading all files first.");
        }
      }
    }

    const submission = await db.$transaction(async (tx) => {
      // The run's lock comes first, so work submitted while the run is withdrawn or decided cannot
      // reopen it, attempts are numbered one at a time, and no two of them spend the same review.
      await lockRun(tx, projectRun.id);
      const run = await tx.projectRun.findUniqueOrThrow({ where: { id: projectRun.id } });
      if (!open.includes(run.status)) throw new ActionError(notAccepting);
      if (await hasOpenRefund(tx, projectRun.orderItemId)) {
        throw new ActionError(
          "You have a refund open for this project. It must be decided before you hand in more work.",
        );
      }
      await requireOpenForWork(tx, projectRun.id);
      if (await appealBeingMarked(tx, projectRun.id)) {
        throw new ActionError(
          "A different mentor is marking this work again, so it can't be changed now.",
        );
      }
      const latest = await tx.stepSubmission.findFirst({
        where: { projectRunId: projectRun.id, projectStepId: projectStep.id },
        orderBy: { attemptNo: "desc" },
        select: { attemptNo: true, status: true },
      });
      if (latest?.status === "APPROVED") {
        throw new ActionError("This step is already approved, so it can't be submitted again.");
      }
      const attemptNo = (latest?.attemptNo ?? 0) + 1;
      if (attemptNo > attemptsAllowed(run)) {
        throw new ActionError(
          selfCheck
            ? "You've handed in this step as often as you can. What you handed in last counts."
            : "You've handed in this step as often as you can. Contact support: our team can allow one more review, and with it more attempts.",
        );
      }
      const { steps, plan } = await loadRunProgress(tx, run);
      const forReview = !selfCheck && plan.canReview(projectStep.id);
      const now = new Date();
      const assignment = await tx.mentorAssignment.findFirst({
        where: { projectRunId: projectRun.id, unassignedAt: null, role: "PRIMARY" },
        include: { mentorProfile: true },
      });
      const handedIn = { id: projectStep.id, status: forReview ? "IN_REVIEW" : "SUBMITTED" } as const;
      const ready = readyForFinalMarking(
        steps.map((s) => (s.id === projectStep.id ? { ...s, latest: handedIn } : s)),
      );
      // Work handed in again does not give the mentor new days. A review that staff allowed after everything
      // was handed in ends the wait for the final marking, and the days it was late are given back now.
      const finalMarkingDueAt =
        ready && assignment ? (run.finalMarkingDueAt ?? reviewDueAt(now)) : null;
      const lateDays =
        run.finalMarkingDueAt && !finalMarkingDueAt
          ? await giveDaysBack(tx, run, { LATE_REVIEW: await lateNow(tx, run.id, now) }, {
              userId: ctx.session.user.id,
              kind: "USER",
            })
          : 0;
      const status = forReview ? "IN_REVIEW" : selfCheck ? run.status : "IN_PROGRESS";
      const moved = await tx.projectRun.updateMany({
        where: { id: run.id, status: run.status },
        data: {
          status,
          finalMarkingDueAt,
          dueAt: run.dueAt && addDays(run.dueAt, lateDays),
        },
      });
      if (moved.count !== 1) throw new ActionError(notAccepting);
      if (lateDays > 0 && run.dueAt) {
        await tx.notification.create({
          data: dueDateMoved(
            { ...run, project: projectRun.project },
            `The final marking took longer than 3 days, so you get the extra days back: ${lateDays}.`,
            addDays(run.dueAt, lateDays),
          ),
        });
      }
      const submission = await tx.stepSubmission.create({
        data: {
          projectRunId: projectRun.id,
          projectVersionId: projectRun.projectVersionId,
          projectStepId: projectStep.id,
          attemptNo,
          notes: parsedInput.notes || undefined,
          repoUrl: parsedInput.repoUrl || null,
          artifactUrl: parsedInput.artifactUrl || null,
          status: forReview ? "IN_REVIEW" : "SUBMITTED",
          ...(hasFiles
            ? { files: { create: mediaAssetIds.map((mediaAssetId) => ({ mediaAssetId })) } }
            : {}),
        },
      });

      if (!forReview) {
        // Nothing to review now. The mentor is told once, when the wait for the final marking begins.
        if (assignment && finalMarkingDueAt && !run.finalMarkingDueAt) {
          await tx.notification.create({
            data: {
              userId: assignment.mentorProfile.userId,
              category: "MENTOR",
              title: "Ready for the final marking",
              body: `Everything you review in “${projectRun.project.product.title}” is handed in. Please give the final marking by ${formatIstDate(finalMarkingDueAt)}.`,
              actionUrl: `/mentor/instances/${projectRun.id}`,
            },
          });
        }
        return submission;
      }

      const dueAt = reviewDueAt(now);
      await tx.projectReview.create({
        data: {
          projectRunId: projectRun.id,
          stepSubmissionId: submission.id,
          kind: "MENTOR_CHECKPOINT",
          reviewerId: assignment?.mentorProfile.userId ?? null,
          mentorAssignmentId: assignment?.id ?? null,
          status: "PENDING",
          // With no mentor the 3 days start when one takes over (`replaceMentor`).
          dueAt: assignment ? dueAt : null,
        },
      });
      if (assignment) {
        await tx.notification.create({
          data: {
            userId: assignment.mentorProfile.userId,
            category: "MENTOR",
            title: "Submission awaiting your review",
            body: `“${projectRun.project.product.title}”: please review it by ${formatIstDate(dueAt)}.`,
            actionUrl: `/mentor/instances/${projectRun.id}`,
          },
        });
      }
      return submission;
    });

    revalidatePath(`/learn/projects/${projectRun.id}`);
    return { submissionId: submission.id, inReview: submission.status === "IN_REVIEW" };
  });

/** Mentor time on a review, as they report it. */
const reviewMinutesSchema = z.number().int().min(1).max(24 * 60).optional();

const rubricScoreSchema = z.object({
  rubricCriterionId: z.uuid(),
  score: z.number().min(0),
  /** Ignored: the scale is the criterion's weight (`reviewStepSubmission`). */
  maxScore: z.number().min(1).optional(),
  comment: z.string().max(2000).optional(),
});

/** Read it under the run's lock: a mentor who was replaced meanwhile can no longer decide anything. */
async function requireMentorOfRun(
  tx: Prisma.TransactionClient,
  userId: string,
  projectRunId: string,
) {
  const assignment = await tx.mentorAssignment.findFirst({
    where: {
      projectRunId,
      unassignedAt: null,
      mentorProfile: { userId, status: "ACTIVE" },
    },
    include: { mentorProfile: true },
  });
  if (!assignment) throw new ActionError("You're not the mentor on this project.");
  return assignment;
}

/** Refuses until the project starts, and while a kickoff is owed. The caller holds the run's lock, so the time cannot move meanwhile. */
async function requireOpenForWork(tx: Prisma.TransactionClient, projectRunId: string) {
  const run = await tx.projectRun.findUniqueOrThrow({
    where: { id: projectRunId },
    select: {
      mentorKickoffAt: true,
      kickoffOutcome: true,
      mentorMissedKickoffAt: true,
      studentMissedKickoffAt: true,
    },
  });
  const closed = workNotOpenReason(run, new Date());
  if (closed) throw new ActionError(closed);
}

/** Mentor completes a checkpoint review: approve or request changes. Either way it earns its fee. */
export const reviewStepSubmission = authActionClient
  .inputSchema(
    z.object({
      projectReviewId: z.uuid(),
      decision: z.enum(["APPROVED", "CHANGES_REQUESTED"]),
      summary: z.string().min(10).max(10000),
      minutesSpent: reviewMinutesSchema,
      rubricScores: z.array(rubricScoreSchema).default([]),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    // Checkpoint reviews only: a DEFENSE or AI_FIRST_PASS review completed
    // through here would record a mentor "APPROVED" as that review's verdict —
    // and a passing DEFENSE is what `finalizeProjectRun` gates a PASS on.
    // The caller's mentorship is part of the same lookup, so a review that does
    // not exist and one on someone else's run read the same.
    const notFound = "Review not found or already completed.";
    const review = await db.projectReview.findFirst({
      where: {
        id: parsedInput.projectReviewId,
        kind: "MENTOR_CHECKPOINT",
        status: { in: OPEN_REVIEW_STATUSES },
        projectRun: {
          mentorAssignments: {
            some: {
              unassignedAt: null,
              mentorProfile: { userId: ctx.session.user.id, status: "ACTIVE" },
            },
          },
        },
      },
      include: {
        projectRun: {
          include: {
            project: { include: { product: true } },
            projectVersion: { select: { rubricId: true } },
          },
        },
        stepSubmission: true,
      },
    });
    if (!review) throw new ActionError(notFound);

    // Scores are stored against the criterion id as given, so every one has to
    // be a criterion of the marking guide this run started with — and the scale is the
    // criterion's (its weight), not whatever maximum the caller sends.
    const guide = await db.rubricCriterion.findMany({
      where: { rubricId: review.projectRun.projectVersion.rubricId },
      select: { id: true, weightBps: true },
    });
    // Scores are entered on the criterion's weight scale (percent points).
    const maxScoreOf = new Map(guide.map((c) => [c.id, c.weightBps / 100]));
    if (parsedInput.rubricScores.some((s) => !maxScoreOf.has(s.rubricCriterionId))) {
      throw new ActionError("One of the rubric criteria doesn't belong to this project.");
    }
    for (const s of parsedInput.rubricScores) {
      if (s.score > maxScoreOf.get(s.rubricCriterionId)!) {
        throw new ActionError("A rubric score is above that criterion's maximum.");
      }
    }

    const scores = new Map(
      parsedInput.rubricScores.map((s) => {
        const maxScore = maxScoreOf.get(s.rubricCriterionId)!;
        const scoreBps = maxScore > 0 ? Math.round((s.score / maxScore) * 10000) : 0;
        return [s.rubricCriterionId, { scoreBps, comment: s.comment }];
      }),
    );
    // Null unless every criterion has a score: a missing one is never counted as zero.
    const overall = overallScoreBps(
      guide,
      [...scores].map(([rubricCriterionId, { scoreBps }]) => ({ rubricCriterionId, scoreBps })),
    );

    await db.$transaction(async (tx) => {
      // The run is locked before the review, the order in which a withdrawal takes them.
      await lockRun(tx, review.projectRunId);
      const assignment = await requireMentorOfRun(
        tx,
        ctx.session.user.id,
        review.projectRunId,
      );
      if (await hasOpenRefund(tx, review.projectRun.orderItemId)) {
        throw new ActionError(
          "The student has a refund open for this project. It must be decided before you review more work.",
        );
      }
      await requireOpenForWork(tx, review.projectRunId);
      const now = new Date();
      const late = await lateNow(tx, review.projectRunId, now);
      // Compare-and-swap on kind and status, so a second submit (or a review
      // completed since the read) can't apply its side effects twice. The scores and
      // the hand-in go in before the review completes: a completed review is final.
      const { count } = await tx.projectReview.updateMany({
        where: {
          id: review.id,
          kind: "MENTOR_CHECKPOINT",
          status: { in: OPEN_REVIEW_STATUSES },
        },
        data: { status: "IN_PROGRESS" },
      });
      if (count !== 1) throw new ActionError(notFound);
      for (const [rubricCriterionId, { scoreBps, comment }] of scores) {
        await tx.rubricScore.upsert({
          where: {
            projectReviewId_rubricCriterionId: {
              projectReviewId: review.id,
              rubricCriterionId,
            },
          },
          update: { scoreBps, comment },
          create: {
            projectReviewId: review.id,
            rubricCriterionId,
            scoreBps,
            comment,
          },
        });
      }
      if (review.stepSubmissionId) {
        await tx.reviewedSubmission.create({
          data: {
            projectReviewId: review.id,
            projectRunId: review.projectRunId,
            stepSubmissionId: review.stepSubmissionId,
          },
        });
      }
      const completed = await tx.projectReview.updateMany({
        where: { id: review.id, status: "IN_PROGRESS" },
        data: {
          status: "COMPLETED",
          decision: parsedInput.decision,
          reviewerId: ctx.session.user.id,
          mentorAssignmentId: assignment.id,
          overallScoreBps: overall,
          minutesSpent: parsedInput.minutesSpent,
          summary: parsedInput.summary,
          completedAt: new Date(),
        },
      });
      if (completed.count !== 1) throw new ActionError(notFound);
      await postMentorFee(tx, {
        review: {
          id: review.id,
          kind: "MENTOR_CHECKPOINT",
          projectRunId: review.projectRunId,
        },
        assignment,
        projectTitle: review.projectRun.project.product.title,
        createdById: ctx.session.user.id,
      });
      if (review.stepSubmissionId) {
        await tx.stepSubmission.update({
          where: { id: review.stepSubmissionId },
          data: {
            status: parsedInput.decision === "APPROVED" ? "APPROVED" : "CHANGES_REQUESTED",
          },
        });
      }
      const { dueAt } = await tx.projectRun.findUniqueOrThrow({
        where: { id: review.projectRunId },
        select: { dueAt: true },
      });
      const lateDays = await giveDaysBack(tx, review.projectRun, { LATE_REVIEW: late }, {
        userId: ctx.session.user.id,
        kind: "USER",
      });
      const withLateDays = dueAt && addDays(dueAt, lateDays);
      // Whoever has to change something gets at least 3 full days for it, also when the date is near or past.
      const toFix = parsedInput.decision === "CHANGES_REQUESTED" ? reviewDueAt(now) : null;
      const newDueAt = withLateDays && toFix && toFix > withLateDays ? toFix : withLateDays;
      const steps = await loadRunSteps(tx, review.projectRun);
      // Only a project still being worked on moves. A checkpoint left pending
      // and completed after the final verdict must not pull a PASSED (or
      // refunded, withdrawn) run back into progress; the whole review
      // rolls back instead.
      const moved = await tx.projectRun.updateMany({
        where: {
          id: review.projectRunId,
          status: { in: ["IN_PROGRESS", "IN_REVIEW", "CHANGES_REQUESTED"] },
        },
        data: {
          status: parsedInput.decision === "APPROVED" ? "IN_PROGRESS" : "CHANGES_REQUESTED",
          dueAt: newDueAt,
          // The last step a mentor reviews was approved, so the final marking is next.
          finalMarkingDueAt: readyForFinalMarking(steps) ? reviewDueAt(now) : null,
        },
      });
      if (moved.count !== 1) throw new ActionError("This project is already finalised.");
      if (withLateDays && newDueAt && newDueAt > withLateDays) {
        await recordTimeGiven(tx, {
          projectRunId: review.projectRunId,
          reason: "TIME_TO_FIX",
          from: withLateDays,
          to: newDueAt,
          givenById: ctx.session.user.id,
          projectReviewId: review.id,
        });
      }
      if (dueAt && newDueAt && newDueAt > dueAt) {
        const late =
          lateDays > 0
            ? `The review took longer than 3 days, so you get the extra days back: ${lateDays}. `
            : "";
        const fix = newDueAt === toFix ? "You have at least 3 days to make the changes. " : "";
        await tx.notification.create({
          data: dueDateMoved(review.projectRun, `${late}${fix}`.trim(), newDueAt),
        });
      }
      await tx.notification.create({
        data: {
          userId: review.projectRun.userId,
          category: "PROJECT",
          title:
            parsedInput.decision === "APPROVED"
              ? "Step approved ✓"
              : "Changes requested on your step",
          body: parsedInput.summary.slice(0, 200),
          actionUrl: `/learn/projects/${review.projectRunId}`,
        },
      });
    }, FINALIZE_TX_OPTIONS);

    revalidatePath(`/mentor/instances/${review.projectRunId}`);
    return { ok: true };
  });

/** Why this run cannot be passed now, or null. The caller holds the run's lock. */
async function passBlocker(
  tx: Prisma.TransactionClient,
  run: { id: string; project: { defenseRequired: boolean } },
  steps: RunStep[],
): Promise<string | null> {
  // The latest attempt decides. Work handed in after the last step review is judged by this verdict.
  // Self-checks are the student's own, so they never stand in the way of a PASS.
  const missing = steps.filter((s) => s.isReviewCheckpoint && !isStepDone(s));
  if (missing.length > 0) {
    return `These steps are not approved or handed in for the final marking yet: ${missing.map((s) => s.title).join(", ")}.`;
  }

  // A run can have only self-checks, and those need no work attached.
  const handedIn = await tx.stepSubmission.count({
    where: {
      projectRunId: run.id,
      OR: [
        { projectStep: { isReviewCheckpoint: true } },
        { notes: { not: null } },
        { repoUrl: { not: null } },
        { artifactUrl: { not: null } },
        { files: { some: {} } },
      ],
    },
  });
  if (handedIn === 0) return "Nothing has been handed in yet, so there is nothing to pass.";

  // The credential says a live defense was passed, so one must have been: the current verdict of a
  // DEFENSE review, after any appeal, is PASS.
  if (run.project.defenseRequired) {
    const defense = await tx.projectReview.findFirst({
      where: { projectRunId: run.id, decision: "PASS", ...currentVerdictWhere("DEFENSE") },
      select: { id: true },
    });
    if (!defense) {
      return "This project requires a live defense. Record a passing defense review before issuing a PASS.";
    }
  }
  return null;
}

/**
 * Mentor's final marking: a score for every criterion of the run's own guide, and PASS or FAIL. The
 * overall result is computed here, never sent. PASS issues the credential. The review earns its fixed
 * fee whichever way it goes, so a mentor is never paid for passing someone. After a FAIL
 * only staff can allow another (`grantReviewRound`, or `decideAppeal` for a different mentor), which
 * replaces the first verdict.
 */
export const finalizeProjectRun = authActionClient
  .inputSchema(
    z.object({
      projectRunId: z.uuid(),
      decision: z.enum(["PASS", "FAIL"]),
      summary: z.string().min(20).max(10000),
      /** One per criterion, in basis points: a missing score is an error, never a zero. */
      scores: z
        .array(
          z.object({ rubricCriterionId: z.uuid(), scoreBps: z.number().int().min(0).max(10_000) }),
        )
        .max(100),
      /** The latest hand-in of each step a mentor reviews, as the page showed them: only work the mentor saw is marked. */
      stepSubmissionIds: z.array(z.uuid()).max(100),
      minutesSpent: reviewMinutesSchema,
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, decision } = parsedInput;
    const projectRun = await db.projectRun.findFirst({
      where: {
        id: projectRunId,
        mentorAssignments: {
          some: {
            unassignedAt: null,
            mentorProfile: { userId: ctx.session.user.id, status: "ACTIVE" },
          },
        },
      },
      include: {
        project: { include: { product: true } },
        // The guide this run started with; the run never changes it.
        projectVersion: {
          select: {
            rubric: {
              select: {
                criteria: {
                  orderBy: { position: "asc" },
                  select: { id: true, name: true, weightBps: true },
                },
              },
            },
          },
        },
      },
    });
    if (!projectRun) throw new ActionError("You're not the mentor on this project.");
    const { criteria } = projectRun.projectVersion.rubric;
    const gaps = markingGaps(criteria, parsedInput.scores);
    const finalScoreBps = overallScoreBps(criteria, parsedInput.scores);
    if (gaps || finalScoreBps === null) throw new ActionError(gaps ?? "The scores are incomplete.");

    try {
      await db.$transaction(async (tx) => {
        // Everything below is read under this lock, so work handed in, a mentor replaced or a refund
        // requested at the same moment either came first and counts, or waits and is refused.
        await lockRun(tx, projectRun.id);
        const assignment = await requireMentorOfRun(tx, ctx.session.user.id, projectRun.id);
        const appeal = await appealBeingMarked(tx, projectRun.id);
        if (appeal?.firstReviewerId === ctx.session.user.id) {
          throw new ActionError("You gave the marking under appeal, so a different mentor marks it now.");
        }
        const moved = await tx.projectRun.updateMany({
          where: { id: projectRun.id, status: { in: UNFINISHED_RUN_STATUSES } },
          data: {
            status: decision === "PASS" ? "PASSED" : "FAILED",
            completedAt: new Date(),
            finalScoreBps,
          },
        });
        if (moved.count !== 1) throw new ActionError("This project is already finalized.");
        if (await hasOpenRefund(tx, projectRun.orderItemId)) {
          throw new ActionError(
            "The student has a refund open for this project. It must be decided before a final verdict.",
          );
        }
        await requireOpenForWork(tx, projectRun.id);
        const run = await tx.projectRun.findUniqueOrThrow({ where: { id: projectRun.id } });
        const { steps, plan } = await loadRunProgress(tx, run);
        const now = new Date();
        let dueAt = run.dueAt;
        const waiting = await tx.projectReview.count({
          where: { projectRunId: run.id, status: { in: OPEN_REVIEW_STATUSES } },
        });
        if (waiting > 0) {
          throw new ActionError("Finish the reviews that are still waiting before the final marking.");
        }
        // Work handed in again for the final marking opens no review, so nothing else would show it. A
        // self-check ticked off meanwhile holds nothing up.
        const seen = new Set(parsedInput.stepSubmissionIds);
        const marked = stepsToMark(steps);
        const unseen = marked
          .filter((s) => s.latest && !seen.has(s.latest.id))
          .map((s) => s.title);
        if (unseen.length > 0) throw new ActionError(workNotSeen(unseen));
        if (decision === "PASS") {
          const blocked = await passBlocker(tx, projectRun, steps);
          if (blocked) throw new ActionError(blocked);
        } else {
          const stepsLeft = marked
            .filter((s) => !isStepDone(s))
            .map((s) => s.title);
          // An appeal is about work that was already failed, and the student cannot change it meanwhile.
          const tooEarly = appeal ? null : failNotAllowedReason({ dueAt, stepsLeft }, now);
          if (tooEarly) throw new ActionError(tooEarly);
          // Staff can open the run again, and the date then counts from this one.
          const lateDays = await giveDaysBack(
            tx,
            run,
            { LATE_REVIEW: await lateNow(tx, run.id, now) },
            { userId: ctx.session.user.id, kind: "USER" },
          );
          dueAt = dueAt && addDays(dueAt, lateDays);
          if (lateDays > 0 && dueAt) {
            await tx.notification.create({
              data: dueDateMoved(
                { ...run, project: projectRun.project },
                `The final marking took longer than 3 days, so you get the extra days back: ${lateDays}. They count if our team opens the project again.`,
                dueAt,
              ),
            });
          }
        }
        await tx.projectRun.updateMany({
          where: { id: run.id, status: run.status },
          data: { dueAt, finalMarkingDueAt: null },
        });

        // One is always kept for this, so it can only be missing if something above is wrong.
        if (plan.left < 1) throw new ActionError("This project has no mentor review left.");
        // A verdict that staff allowed after a FAIL supersedes it.
        const failed = await tx.projectReview.findFirst({
          where: { projectRunId: projectRun.id, ...currentVerdictWhere("MENTOR_FINAL") },
          select: { id: true },
        });
        // The scores and the hand-ins go in before the review completes: a completed review is final. After an
        // appeal the database checks that these are the hand-ins of the marking it replaces.
        const verdict = await tx.projectReview.create({
          data: {
            projectRunId: projectRun.id,
            kind: "MENTOR_FINAL",
            reviewerId: ctx.session.user.id,
            mentorAssignmentId: assignment.id,
            status: "IN_PROGRESS",
            supersedesReviewId: failed?.id,
            rubricScores: { create: parsedInput.scores },
            reviewedWork: {
              create: marked.flatMap((s) => (s.latest ? [{ stepSubmissionId: s.latest.id }] : [])),
            },
          },
          select: { id: true },
        });
        // The partial unique on the original verdict of (run, kind) rejects a second PASS/FAIL.
        await tx.projectReview.update({
          where: { id: verdict.id },
          data: {
            status: "COMPLETED",
            decision,
            overallScoreBps: finalScoreBps,
            minutesSpent: parsedInput.minutesSpent,
            summary: parsedInput.summary,
            completedAt: new Date(),
          },
        });
        await postMentorFee(tx, {
          review: { id: verdict.id, kind: "MENTOR_FINAL", projectRunId: projectRun.id },
          assignment,
          projectTitle: projectRun.project.product.title,
          createdById: ctx.session.user.id,
        });
      }, FINALIZE_TX_OPTIONS);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ActionError(TERMINAL_VERDICT_CONFLICT);
      throw err;
    }

    chatsChanged({ projectRunId: projectRun.id });
    if (parsedInput.decision === "PASS") {
      // The verdict is committed, so a failure here must not read as one to the mentor. The daily job
      // issues what is missing (`issueMissingProjectCredentials`).
      await issueProjectCredential(projectRun.id).catch((err) =>
        Sentry.captureException(err, {
          tags: { area: "credential" },
          extra: { projectRunId: projectRun.id, note: "the daily job tries again" },
        }),
      );
      // Program rollup: a passed capstone may complete a program.
      const { rollupProjectCompletion } = await import(
        "@/lib/enterprise/program-progress"
      );
      await rollupProjectCompletion(projectRun.id);
    }
    await db.notification.create({
      data: {
        userId: projectRun.userId,
        category: "PROJECT",
        title:
          parsedInput.decision === "PASS"
            ? "Project passed — mentor-verified 🏆"
            : "Final review: not passed",
        body: parsedInput.summary.slice(0, 200),
        actionUrl: `/learn/projects/${projectRun.id}`,
      },
    });

    revalidatePath(`/mentor/instances/${projectRun.id}`);
    return { ok: true };
  });
