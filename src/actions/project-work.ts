"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { postMentorFee } from "@/lib/commerce/mentor-fees";
import { issueProjectCredential } from "@/lib/credentials/issue";
import { currentVerdictWhere } from "@/lib/learning/verdict";
import { MAX_SUBMISSION_FILES } from "@/lib/learning/uploads";
import { STORAGE_BUCKETS } from "@/lib/storage";
import { ActionError, authActionClient } from "@/lib/safe-action";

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
      repoUrl: z.url().optional().or(z.literal("")),
      artifactUrl: z.url().optional().or(z.literal("")),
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

    const prior = await db.milestoneSubmission.count({
      where: { projectInstanceId: instance.id, milestoneId: milestone.id },
    });

    const submission = await db.$transaction(async (tx) => {
      const submission = await tx.milestoneSubmission.create({
        data: {
          projectInstanceId: instance.id,
          projectId: instance.projectId,
          milestoneId: milestone.id,
          attemptNo: prior + 1,
          notes: parsedInput.notes || undefined,
          repoUrl: parsedInput.repoUrl || null,
          artifactUrl: parsedInput.artifactUrl || null,
          status: "IN_REVIEW",
          ...(hasFiles
            ? { files: { create: mediaAssetIds.map((mediaAssetId) => ({ mediaAssetId })) } }
            : {}),
        },
      });
      // Compare-and-swap, so work submitted while the run is withdrawn or decided cannot reopen it.
      const moved = await tx.projectInstance.updateMany({
        where: { id: instance.id, status: { in: ["IN_PROGRESS", "CHANGES_REQUESTED"] } },
        data: { status: "IN_REVIEW" },
      });
      if (moved.count !== 1) {
        throw new ActionError("This project isn't accepting submissions right now.");
      }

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
          turnaroundTargetAt: new Date(Date.now() + slaHours * 3600_000),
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

async function requireMentorOfInstance(userId: string, projectInstanceId: string) {
  const assignment = await db.mentorAssignment.findFirst({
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
        status: { in: ["PENDING", "IN_PROGRESS"] },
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
    const assignment = await requireMentorOfInstance(
      ctx.session.user.id,
      review.projectInstanceId,
    );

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
      await tx.$queryRaw`SELECT "id" FROM "project_instances" WHERE "id" = ${review.projectInstanceId}::uuid FOR UPDATE`;
      // Compare-and-swap on kind and status, so a second submit (or a review
      // completed since the read) can't apply its side effects twice. The scores
      // go in before the review completes: a completed review is final.
      const { count } = await tx.projectReview.updateMany({
        where: {
          id: review.id,
          kind: "MENTOR_CHECKPOINT",
          status: { in: ["PENDING", "IN_PROGRESS"] },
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
      finalScore: z.number().min(0).max(100),
      minutesSpent: reviewMinutesSchema,
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const assignment = await requireMentorOfInstance(
      ctx.session.user.id,
      parsedInput.projectInstanceId,
    );
    const instance = await db.projectInstance.findUniqueOrThrow({
      where: { id: parsedInput.projectInstanceId },
      include: { project: true },
    });
    if (["PASSED", "FAILED", "REFUNDED", "WITHDRAWN"].includes(instance.status)) {
      throw new ActionError("This project is already finalized.");
    }

    // All review-checkpoint milestones must have an approved submission.
    if (parsedInput.decision === "PASS") {
      const checkpoints = await db.milestone.findMany({
        where: { projectId: instance.projectId, isReviewCheckpoint: true },
        select: { id: true },
      });
      for (const cp of checkpoints) {
        const approved = await db.milestoneSubmission.findFirst({
          where: {
            projectInstanceId: instance.id,
            milestoneId: cp.id,
            status: "APPROVED",
          },
        });
        if (!approved) {
          throw new ActionError(
            "All mentor-checkpoint milestones must be approved before a PASS.",
          );
        }
      }

      // The credential says a live defense was passed, so one must have been: the
      // current verdict of a DEFENSE review, after any appeal, is PASS.
      if (instance.project.defenseRequired) {
        const defense = await db.projectReview.findFirst({
          where: {
            projectInstanceId: instance.id,
            decision: "PASS",
            ...currentVerdictWhere("DEFENSE"),
          },
          select: { id: true },
        });
        if (!defense) {
          throw new ActionError(
            "This project requires a live defense. Record a passing defense review before issuing a PASS.",
          );
        }
      }
    }

    try {
      await db.$transaction(async (tx) => {
        // The partial unique on the original verdict of (instance, kind) rejects a second
        // PASS/FAIL; the status swap below also refuses an already-finalised instance.
        const verdict = await tx.projectReview.create({
          data: {
            projectInstanceId: instance.id,
            kind: "MENTOR_FINAL",
            reviewerId: ctx.session.user.id,
            mentorAssignmentId: assignment.id,
            status: "COMPLETED",
            decision: parsedInput.decision,
            overallScoreBps: Math.round(parsedInput.finalScore * 100),
            minutesSpent: parsedInput.minutesSpent,
            summary: parsedInput.summary,
            completedAt: new Date(),
          },
          select: { id: true },
        });
        const moved = await tx.projectInstance.updateMany({
          where: {
            id: instance.id,
            status: {
              in: ["PENDING_KICKOFF", "IN_PROGRESS", "IN_REVIEW", "CHANGES_REQUESTED", "DEFENSE_PENDING"],
            },
          },
          data: {
            status: parsedInput.decision === "PASS" ? "PASSED" : "FAILED",
            completedAt: new Date(),
            finalScoreBps: Math.round(parsedInput.finalScore * 100),
          },
        });
        if (moved.count !== 1) throw new ActionError("This project is already finalized.");

        // Read after the swap above holds the instance row lock, which refund
        // approval also takes: a refund the learner has open (or an admin is
        // processing) must settle first, or a decided project would be refunded.
        if (instance.orderItemId) {
          const openRefund = await tx.refund.findFirst({
            where: {
              orderItemId: instance.orderItemId,
              status: { in: ["REQUESTED", "APPROVED", "PROCESSING"] },
            },
            select: { id: true },
          });
          if (openRefund) {
            throw new ActionError(
              "The learner has a refund open for this project. It must be decided before a final verdict.",
            );
          }
        }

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
      await issueProjectCredential(instance.id);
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
