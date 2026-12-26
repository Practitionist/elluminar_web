"use server";

import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { postMentorFee } from "@/lib/commerce/mentor-fees";
import { issueProjectCredential } from "@/lib/credentials/issue";
import {
  failNotAllowedReason,
  hasOpenRefund,
  lockRun,
  OPEN_REVIEW_STATUSES,
  UNFINISHED_RUN_STATUSES,
  workNotOpenReason,
} from "@/lib/learning/project-runs";
import { grantedReviewRounds, reviewRounds } from "@/lib/learning/review-rounds";
import { currentVerdictWhere } from "@/lib/learning/verdict";
import { MAX_SUBMISSION_FILES } from "@/lib/learning/uploads";
import { STORAGE_BUCKETS } from "@/lib/storage";
import { ActionError, authActionClient } from "@/lib/safe-action";
import { optionalHttpUrlSchema } from "@/lib/validation/url";

const TERMINAL_VERDICT_CONFLICT = "A final verdict has already been recorded for this project.";

/** As fulfilment's: the database is a network hop away, and the default 5s budget is too tight. */
const FINALIZE_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

function isUniqueViolation(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/** Learner submits work for a milestone. */
export const submitMilestone = authActionClient
  .inputSchema(
    z.object({
      projectInstanceId: z.uuid(),
      milestoneId: z.uuid(),
      notes: z.string().max(10000).optional(),
      repoUrl: optionalHttpUrlSchema,
      artifactUrl: optionalHttpUrlSchema,
      mediaAssetIds: z.array(z.uuid()).max(MAX_SUBMISSION_FILES).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const instance = await db.projectInstance.findUnique({
      where: { id: parsedInput.projectInstanceId },
      include: { project: true },
    });
    if (!instance || instance.userId !== ctx.session.user.id) {
      throw new ActionError("Project not found.");
    }
    if (!["IN_PROGRESS", "CHANGES_REQUESTED"].includes(instance.status)) {
      throw new ActionError("This project isn't accepting submissions right now.");
    }
    // The FK only proves the milestone exists; it has to be one of this project's.
    const milestone = await db.milestone.findFirst({
      where: { id: parsedInput.milestoneId, projectId: instance.projectId },
      select: { id: true },
    });
    if (!milestone) throw new ActionError("Milestone not found.");
    const mediaAssetIds = [...new Set(parsedInput.mediaAssetIds ?? [])];
    const hasFiles = mediaAssetIds.length > 0;
    if (!parsedInput.notes && !parsedInput.repoUrl && !parsedInput.artifactUrl && !hasFiles) {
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
      // First, and compare-and-swap: it holds the run's row, so work submitted while the run is
      // withdrawn or decided cannot reopen it, and attempts are numbered one at a time.
      const moved = await tx.projectInstance.updateMany({
        where: { id: instance.id, status: { in: ["IN_PROGRESS", "CHANGES_REQUESTED"] } },
        data: { status: "IN_REVIEW" },
      });
      if (moved.count !== 1) {
        throw new ActionError("This project isn't accepting submissions right now.");
      }
      if (await hasOpenRefund(tx, instance.orderItemId)) {
        throw new ActionError(
          "You have a refund open for this project. It must be decided before you hand in more work.",
        );
      }
      await requireOpenForWork(tx, instance.id);
      const attempts = await tx.milestoneSubmission.findMany({
        where: { projectInstanceId: instance.id, milestoneId: milestone.id },
        orderBy: { attemptNo: "desc" },
        select: { id: true, attemptNo: true, status: true },
      });
      const latest = attempts[0];
      if (latest?.status === "APPROVED") {
        throw new ActionError("This milestone is already approved, so it can't be submitted again.");
      }
      const rounds = reviewRounds(
        attempts,
        await grantedReviewRounds(
          tx,
          attempts.map((a) => a.id),
        ),
      );
      if (rounds.used >= rounds.allowed) {
        throw new ActionError(
          `You've used all ${rounds.allowed} attempts at this milestone. Contact support if you need one more.`,
        );
      }
      const submission = await tx.milestoneSubmission.create({
        data: {
          projectInstanceId: instance.id,
          projectId: instance.projectId,
          milestoneId: milestone.id,
          attemptNo: (latest?.attemptNo ?? 0) + 1,
          notes: parsedInput.notes || undefined,
          repoUrl: parsedInput.repoUrl || null,
          artifactUrl: parsedInput.artifactUrl || null,
          status: "IN_REVIEW",
          ...(hasFiles
            ? { files: { create: mediaAssetIds.map((mediaAssetId) => ({ mediaAssetId })) } }
            : {}),
        },
      });

      // Open a mentor review with an SLA target from the tier's settings row.
      const tierSetting = await tx.projectTierSetting.findUnique({
        where: { tier: instance.project.tier },
        select: { reviewSlaHours: true },
      });
      const slaHours = tierSetting?.reviewSlaHours ?? 72;
      const assignment = await tx.mentorAssignment.findFirst({
        where: { projectInstanceId: instance.id, unassignedAt: null, role: "PRIMARY" },
        include: { mentorProfile: true },
      });
      await tx.projectReview.create({
        data: {
          projectInstanceId: instance.id,
          milestoneSubmissionId: submission.id,
          kind: "MENTOR_CHECKPOINT",
          reviewerId: assignment?.mentorProfile.userId ?? null,
          mentorAssignmentId: assignment?.id ?? null,
          status: "PENDING",
          // With no mentor the target starts when one takes over (`replaceMentor`).
          turnaroundTargetAt: assignment ? new Date(Date.now() + slaHours * 3600_000) : null,
        },
      });
      if (assignment) {
        await tx.notification.create({
          data: {
            userId: assignment.mentorProfile.userId,
            category: "MENTOR",
            title: "Submission awaiting your review",
            body: `“${instance.project.title}” — review SLA ${slaHours}h.`,
            actionUrl: `/mentor/instances/${instance.id}`,
          },
        });
      }
      return submission;
    });

    revalidatePath(`/learn/projects/${instance.id}`);
    return { submissionId: submission.id };
  });

/** Mentor time on a review, as they report it. */
const reviewMinutesSchema = z.number().int().min(1).max(24 * 60).optional();

const rubricScoreSchema = z.object({
  rubricCriterionId: z.uuid(),
  score: z.number().min(0),
  /** Ignored: the scale is the criterion's weight (`reviewMilestoneSubmission`). */
  maxScore: z.number().min(1).optional(),
  comment: z.string().max(2000).optional(),
});

/** Read it under the run's lock: a mentor who was replaced meanwhile can no longer decide anything. */
async function requireMentorOfInstance(
  tx: Prisma.TransactionClient,
  userId: string,
  projectInstanceId: string,
) {
  const assignment = await tx.mentorAssignment.findFirst({
    where: {
      projectInstanceId,
      unassignedAt: null,
      mentorProfile: { userId, status: "ACTIVE" },
    },
    include: { mentorProfile: true },
  });
  if (!assignment) throw new ActionError("You're not the mentor on this project.");
  return assignment;
}

/** Refuses until the kickoff time. The caller holds the run's lock, so the time cannot move meanwhile. */
async function requireOpenForWork(tx: Prisma.TransactionClient, projectInstanceId: string) {
  const run = await tx.projectInstance.findUniqueOrThrow({
    where: { id: projectInstanceId },
    select: { mentorKickoffAt: true, dueAt: true },
  });
  const closed = workNotOpenReason(run, new Date());
  if (closed) throw new ActionError(closed);
  return run;
}

/** Mentor completes a checkpoint review: approve or request changes. Either way it earns its fee. */
export const reviewMilestoneSubmission = authActionClient
  .inputSchema(
    z.object({
      projectReviewId: z.uuid(),
      decision: z.enum(["APPROVED", "CHANGES_REQUESTED"]),
      summary: z.string().min(10).max(10000),
      overallScore: z.number().min(0).max(100).optional(),
      minutesSpent: reviewMinutesSchema,
      rubricScores: z.array(rubricScoreSchema).default([]),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    // Checkpoint reviews only: a DEFENSE or AI_FIRST_PASS review completed
    // through here would record a mentor "APPROVED" as that review's verdict —
    // and a passing DEFENSE is what `finalizeProjectInstance` gates a PASS on.
    // The caller's mentorship is part of the same lookup, so a review that does
    // not exist and one on someone else's instance read the same.
    const notFound = "Review not found or already completed.";
    const review = await db.projectReview.findFirst({
      where: {
        id: parsedInput.projectReviewId,
        kind: "MENTOR_CHECKPOINT",
        status: { in: OPEN_REVIEW_STATUSES },
        projectInstance: {
          mentorAssignments: {
            some: {
              unassignedAt: null,
              mentorProfile: { userId: ctx.session.user.id, status: "ACTIVE" },
            },
          },
        },
      },
      include: {
        projectInstance: { include: { project: true } },
        milestoneSubmission: true,
      },
    });
    if (!review) throw new ActionError(notFound);

    // Scores are stored against the criterion id as given, so every one has to
    // be a criterion of this project's rubric — and the scale is the
    // criterion's (its weight), not whatever maximum the caller sends.
    const criterionIds = [...new Set(parsedInput.rubricScores.map((s) => s.rubricCriterionId))];
    const criteria =
      criterionIds.length > 0
        ? await db.rubricCriterion.findMany({
            where: { id: { in: criterionIds }, rubricId: review.projectInstance.project.rubricId },
            select: { id: true, weightBps: true },
          })
        : [];
    if (criteria.length !== criterionIds.length) {
      throw new ActionError("One of the rubric criteria doesn't belong to this project.");
    }
    // Scores are entered on the criterion's weight scale (percent points).
    const maxScoreOf = new Map(criteria.map((c) => [c.id, c.weightBps / 100]));
    for (const s of parsedInput.rubricScores) {
      if (s.score > maxScoreOf.get(s.rubricCriterionId)!) {
        throw new ActionError("A rubric score is above that criterion's maximum.");
      }
    }

    await db.$transaction(async (tx) => {
      // The run is locked before the review, the order in which a withdrawal takes them.
      await lockRun(tx, review.projectInstanceId);
      const assignment = await requireMentorOfInstance(
        tx,
        ctx.session.user.id,
        review.projectInstanceId,
      );
      if (await hasOpenRefund(tx, review.projectInstance.orderItemId)) {
        throw new ActionError(
          "The student has a refund open for this project. It must be decided before you review more work.",
        );
      }
      await requireOpenForWork(tx, review.projectInstanceId);
      // Compare-and-swap on kind and status, so a second submit (or a review
      // completed since the read) can't apply its side effects twice. The scores
      // go in before the review completes: a completed review is final.
      const { count } = await tx.projectReview.updateMany({
        where: {
          id: review.id,
          kind: "MENTOR_CHECKPOINT",
          status: { in: OPEN_REVIEW_STATUSES },
        },
        data: { status: "IN_PROGRESS" },
      });
      if (count !== 1) throw new ActionError(notFound);
      for (const s of parsedInput.rubricScores) {
        const maxScore = maxScoreOf.get(s.rubricCriterionId)!;
        const scoreBps = maxScore > 0 ? Math.round((s.score / maxScore) * 10000) : 0;
        await tx.rubricScore.upsert({
          where: {
            projectReviewId_rubricCriterionId: {
              projectReviewId: review.id,
              rubricCriterionId: s.rubricCriterionId,
            },
          },
          update: { scoreBps, comment: s.comment },
          create: {
            projectReviewId: review.id,
            rubricCriterionId: s.rubricCriterionId,
            scoreBps,
            comment: s.comment,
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
          overallScoreBps:
            parsedInput.overallScore != null ? Math.round(parsedInput.overallScore * 100) : undefined,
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
          projectInstanceId: review.projectInstanceId,
        },
        assignment,
        projectTitle: review.projectInstance.project.title,
        createdById: ctx.session.user.id,
      });
      if (review.milestoneSubmissionId) {
        await tx.milestoneSubmission.update({
          where: { id: review.milestoneSubmissionId },
          data: {
            status: parsedInput.decision === "APPROVED" ? "APPROVED" : "CHANGES_REQUESTED",
          },
        });
      }
      // Only a project still being worked on moves. A checkpoint left pending
      // and completed after the final verdict must not pull a PASSED (or
      // refunded, withdrawn) instance back into progress; the whole review
      // rolls back instead.
      const moved = await tx.projectInstance.updateMany({
        where: {
          id: review.projectInstanceId,
          status: { in: ["IN_PROGRESS", "IN_REVIEW", "CHANGES_REQUESTED"] },
        },
        data: {
          status: parsedInput.decision === "APPROVED" ? "IN_PROGRESS" : "CHANGES_REQUESTED",
        },
      });
      if (moved.count !== 1) throw new ActionError("This project is already finalised.");
      await tx.notification.create({
        data: {
          userId: review.projectInstance.userId,
          category: "PROJECT",
          title:
            parsedInput.decision === "APPROVED"
              ? "Milestone approved ✓"
              : "Changes requested on your milestone",
          body: parsedInput.summary.slice(0, 200),
          actionUrl: `/learn/projects/${review.projectInstanceId}`,
        },
      });
    }, FINALIZE_TX_OPTIONS);

    revalidatePath(`/mentor/instances/${review.projectInstanceId}`);
    return { ok: true };
  });

/** Why this run cannot be passed now, or null. The caller holds the run's lock. */
async function passBlocker(
  tx: Prisma.TransactionClient,
  run: { id: string; projectId: string; project: { defenseRequired: boolean } },
): Promise<string | null> {
  const waiting = await tx.projectReview.count({
    where: { projectInstanceId: run.id, status: { in: OPEN_REVIEW_STATUSES } },
  });
  if (waiting > 0) return "Finish the reviews that are still waiting before a PASS.";

  // The latest attempt decides: an approval that a later attempt replaced no longer counts.
  const checkpoints = await tx.milestone.findMany({
    where: { projectId: run.projectId, isReviewCheckpoint: true },
    select: {
      submissions: {
        where: { projectInstanceId: run.id },
        orderBy: { attemptNo: "desc" },
        take: 1,
        select: { status: true },
      },
    },
  });
  if (checkpoints.some((c) => c.submissions[0]?.status !== "APPROVED")) {
    return "The latest attempt of every mentor-checkpoint milestone must be approved before a PASS.";
  }

  // The credential says a live defense was passed, so one must have been: the current verdict of a
  // DEFENSE review, after any appeal, is PASS.
  if (run.project.defenseRequired) {
    const defense = await tx.projectReview.findFirst({
      where: { projectInstanceId: run.id, decision: "PASS", ...currentVerdictWhere("DEFENSE") },
      select: { id: true },
    });
    if (!defense) {
      return "This project requires a live defense. Record a passing defense review before issuing a PASS.";
    }
  }
  return null;
}

/**
 * Mentor's final verdict. PASS issues the credential. The review earns its fixed
 * fee whichever way it goes, so a mentor is never paid for passing someone.
 */
export const finalizeProjectInstance = authActionClient
  .inputSchema(
    z.object({
      projectInstanceId: z.uuid(),
      decision: z.enum(["PASS", "FAIL"]),
      summary: z.string().min(20).max(10000),
      /** Required: a missing score is an error, never a zero. */
      finalScore: z.number().min(0).max(100),
      minutesSpent: reviewMinutesSchema,
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectInstanceId, decision } = parsedInput;
    const instance = await db.projectInstance.findFirst({
      where: {
        id: projectInstanceId,
        mentorAssignments: {
          some: {
            unassignedAt: null,
            mentorProfile: { userId: ctx.session.user.id, status: "ACTIVE" },
          },
        },
      },
      include: { project: true },
    });
    if (!instance) throw new ActionError("You're not the mentor on this project.");

    try {
      await db.$transaction(async (tx) => {
        // Everything below is read under this lock, so work handed in, a mentor replaced or a refund
        // requested at the same moment either came first and counts, or waits and is refused.
        await lockRun(tx, instance.id);
        const assignment = await requireMentorOfInstance(tx, ctx.session.user.id, instance.id);
        const finalScoreBps = Math.round(parsedInput.finalScore * 100);
        const moved = await tx.projectInstance.updateMany({
          where: { id: instance.id, status: { in: UNFINISHED_RUN_STATUSES } },
          data: {
            status: decision === "PASS" ? "PASSED" : "FAILED",
            completedAt: new Date(),
            finalScoreBps,
          },
        });
        if (moved.count !== 1) throw new ActionError("This project is already finalized.");
        if (await hasOpenRefund(tx, instance.orderItemId)) {
          throw new ActionError(
            "The student has a refund open for this project. It must be decided before a final verdict.",
          );
        }
        const { dueAt } = await requireOpenForWork(tx, instance.id);
        if (decision === "PASS") {
          const blocked = await passBlocker(tx, instance);
          if (blocked) throw new ActionError(blocked);
        } else {
          const submissions = await tx.milestoneSubmission.count({
            where: { projectInstanceId: instance.id },
          });
          const tooEarly = failNotAllowedReason({ dueAt, submissions }, new Date());
          if (tooEarly) throw new ActionError(tooEarly);
          // Work still waiting for a review gets none: the run is over, and no fee is earned for it.
          await tx.projectReview.updateMany({
            where: { projectInstanceId: instance.id, status: { in: OPEN_REVIEW_STATUSES } },
            data: { status: "CANCELLED" },
          });
        }

        // The partial unique on the original verdict of (instance, kind) rejects a second PASS/FAIL.
        const verdict = await tx.projectReview.create({
          data: {
            projectInstanceId: instance.id,
            kind: "MENTOR_FINAL",
            reviewerId: ctx.session.user.id,
            mentorAssignmentId: assignment.id,
            status: "COMPLETED",
            decision,
            overallScoreBps: finalScoreBps,
            minutesSpent: parsedInput.minutesSpent,
            summary: parsedInput.summary,
            completedAt: new Date(),
          },
          select: { id: true },
        });
        await postMentorFee(tx, {
          review: { id: verdict.id, kind: "MENTOR_FINAL", projectInstanceId: instance.id },
          assignment,
          projectTitle: instance.project.title,
          createdById: ctx.session.user.id,
        });
      }, FINALIZE_TX_OPTIONS);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ActionError(TERMINAL_VERDICT_CONFLICT);
      throw err;
    }

    if (parsedInput.decision === "PASS") {
      // The verdict is committed, so a failure here must not read as one to the mentor. The daily job
      // issues what is missing (`issueMissingProjectCredentials`).
      await issueProjectCredential(instance.id).catch((err) =>
        Sentry.captureException(err, {
          tags: { area: "credential" },
          extra: { projectInstanceId: instance.id, note: "the daily job tries again" },
        }),
      );
      // Program rollup: a passed capstone may complete a program.
      const { rollupProjectCompletion } = await import(
        "@/lib/enterprise/program-progress"
      );
      await rollupProjectCompletion(instance.id);
    }
    await db.notification.create({
      data: {
        userId: instance.userId,
        category: "PROJECT",
        title:
          parsedInput.decision === "PASS"
            ? "Project passed — mentor-verified 🏆"
            : "Final review: not passed",
        body: parsedInput.summary.slice(0, 200),
        actionUrl: `/learn/projects/${instance.id}`,
      },
    });

    revalidatePath(`/mentor/instances/${instance.id}`);
    return { ok: true };
  });
