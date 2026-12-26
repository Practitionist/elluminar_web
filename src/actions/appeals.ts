"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import {
  APPEAL_DECIDED,
  APPEAL_REQUESTED,
  appealBlocker,
  loadVerdict,
} from "@/lib/learning/appeals";
import { reviewDueAt } from "@/lib/learning/due-dates";
import {
  createPrimaryAssignment,
  FEES_STAY,
  FORMER_MENTOR_TITLE,
  mentorBlocker,
} from "@/lib/learning/mentor-assignments";
import { hasOpenRefund, lockRun } from "@/lib/learning/project-runs";
import { lockRunForExtraReview, PAYMENT_ENDED, paymentEnded } from "@/lib/learning/reopen";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { ActionError, adminActionClient, ownerActionClient } from "@/lib/safe-action";

const APPEAL_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };
const ALREADY_DECIDED = "This appeal was already decided. Reload the page.";

/** A student asks for a FAIL to be marked again by a different mentor, once, within the time allowed. */
export const requestAppeal = ownerActionClient
  .inputSchema(
    z.object({ projectInstanceId: z.uuid(), reason: z.string().trim().min(20).max(3000) }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectInstanceId, reason } = parsedInput;
    const userId = ctx.session.user.id;
    await db.$transaction(async (tx) => {
      await lockRun(tx, projectInstanceId);
      const run = await tx.projectInstance.findFirst({
        where: { id: projectInstanceId, userId },
        select: { id: true, status: true, organizationId: true, project: { select: { title: true } } },
      });
      if (!run) throw new ActionError("Project not found.");
      const verdict = await loadVerdict(tx, run.id);
      const blocked = appealBlocker(run, verdict, new Date());
      if (blocked || !verdict) throw new ActionError(blocked ?? "Project not found.");
      const appeal = await tx.verdictAppeal.create({
        data: { projectReviewId: verdict.id, reason },
        select: { id: true },
      });
      await notifyStaff(tx, {
        category: "PROJECT",
        title: "A student appealed a final marking",
        body: `“${run.project.title}”. Decide whether a different mentor marks it once more.`,
        actionUrl: "/admin/projects",
      });
      await writeAudit(tx, {
        actorUserId: userId,
        actorKind: "USER",
        organizationId: run.organizationId,
        action: APPEAL_REQUESTED,
        entityType: "VerdictAppeal",
        entityId: appeal.id,
      });
    }, APPEAL_TX_OPTIONS);
    revalidatePath(`/learn/projects/${projectInstanceId}`);
    revalidatePath("/admin/projects");
    return { ok: true };
  });

/**
 * Staff decide an appeal. Accepting it allows one extra review and gives the run to a different mentor,
 * who marks the work as it was handed in and earns the usual fee of a final marking. The mentor is
 * chosen here, so an accepted appeal never waits for one.
 */
export const decideAppeal = adminActionClient
  .inputSchema(
    z.discriminatedUnion("decision", [
      z.object({
        decision: z.literal("ACCEPTED"),
        appealId: z.uuid(),
        mentorProfileId: z.uuid(),
      }),
      z.object({
        decision: z.literal("DECLINED"),
        appealId: z.uuid(),
        /** The student reads it. */
        note: z.string().trim().min(20).max(3000),
      }),
    ]),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { appealId } = parsedInput;
    const actorUserId = ctx.session.user.id;
    const now = new Date();
    const appealed = await db.verdictAppeal.findUnique({
      where: { id: appealId },
      select: { projectReview: { select: { projectInstanceId: true } } },
    });
    if (!appealed) throw new ActionError("Appeal not found.");
    const { projectInstanceId } = appealed.projectReview;

    await db.$transaction(async (tx) => {
      const accepted = parsedInput.decision === "ACCEPTED" ? parsedInput : null;
      const { run, mentor } = await lockRunForExtraReview(
        tx,
        projectInstanceId,
        accepted?.mentorProfileId,
      );
      if (!run) throw new ActionError("Appeal not found.");
      if (run.userId === actorUserId) {
        throw new ActionError("Someone else on the team has to decide your own appeal.");
      }
      const verdict = await loadVerdict(tx, run.id);
      if (run.status !== "FAILED" || verdict?.appeal?.id !== appealId) {
        throw new ActionError(ALREADY_DECIDED);
      }
      const decided = await tx.verdictAppeal.updateMany({
        where: { id: appealId, status: "OPEN" },
        data: {
          status: parsedInput.decision,
          decidedAt: now,
          decidedById: actorUserId,
          decisionNote: parsedInput.decision === "DECLINED" ? parsedInput.note : null,
        },
      });
      if (decided.count !== 1) throw new ActionError(ALREADY_DECIDED);
      const audit = {
        actorUserId,
        actorKind: "ADMIN" as const,
        organizationId: run.organizationId,
        action: APPEAL_DECIDED,
        entityType: "VerdictAppeal",
        entityId: appealId,
      };
      const status = { field: "status", before: "OPEN", after: parsedInput.decision };

      if (!accepted) {
        await tx.notification.create({
          data: {
            userId: run.userId,
            category: "PROJECT",
            title: "Your appeal was declined",
            body: `The final marking of “${run.project.title}” stands. The reason is on the project page.`,
            actionUrl: `/learn/projects/${run.id}`,
          },
        });
        await writeAudit(tx, { ...audit, changes: [status] });
        return;
      }

      if (!mentor) throw new ActionError("Mentor not available.");
      const blocked = mentorBlocker({
        mentor: mentor.profile,
        activeRuns: mentor.activeRuns,
        run,
        appealedReviewerId: verdict.reviewerId,
      });
      if (blocked) throw new ActionError(blocked);
      if (paymentEnded(run, now)) throw new ActionError(PAYMENT_ENDED);
      if (await hasOpenRefund(tx, run.orderItemId)) {
        throw new ActionError("The student has a refund open for this project. Decide it first.");
      }
      const reopened = await tx.projectInstance.updateMany({
        where: { id: run.id, status: "FAILED", extraReviews: run.extraReviews },
        data: {
          status: "IN_PROGRESS",
          extraReviews: run.extraReviews + 1,
          completedAt: null,
          finalScoreBps: null,
          finalMarkingDueAt: reviewDueAt(now),
        },
      });
      if (reopened.count !== 1) {
        throw new ActionError("The project changed meanwhile. Reload and retry.");
      }
      // Work the first mentor failed without its step review is judged in the new final marking.
      await tx.milestoneSubmission.updateMany({
        where: { projectInstanceId: run.id, status: "IN_REVIEW" },
        data: { status: "SUBMITTED" },
      });
      const former = await tx.mentorAssignment.findMany({
        where: { projectInstanceId: run.id, unassignedAt: null },
        select: { mentorProfileId: true, mentorProfile: { select: { userId: true } } },
      });
      await tx.mentorAssignment.updateMany({
        where: { projectInstanceId: run.id, unassignedAt: null },
        data: { unassignedAt: now },
      });
      await createPrimaryAssignment(tx, {
        projectInstanceId: run.id,
        mentorProfileId: mentor.profile.id,
        project: run.project,
        assignedById: actorUserId,
      });
      await tx.notification.createMany({
        data: [
          {
            userId: run.userId,
            category: "PROJECT",
            title: "Your appeal was accepted",
            body: `A different mentor will mark “${run.project.title}” once more, as you handed it in. That result is final.`,
            actionUrl: `/learn/projects/${run.id}`,
          },
          {
            userId: mentor.profile.userId,
            category: "MENTOR",
            title: "A project to mark after an appeal",
            body: `Give “${run.project.title}” a new final marking. The student can't change the work meanwhile. Please give it by ${formatIstDate(reviewDueAt(now))}.`,
            actionUrl: `/mentor/instances/${run.id}`,
          },
          ...former
            .filter((a) => a.mentorProfileId !== mentor.profile.id)
            .map((a) => ({
              userId: a.mentorProfile.userId,
              category: "MENTOR" as const,
              title: FORMER_MENTOR_TITLE,
              body: `The student appealed the final marking of “${run.project.title}”, and a different mentor marks it once more. ${FEES_STAY}`,
              actionUrl: "/mentor",
            })),
        ],
      });
      await writeAudit(tx, {
        ...audit,
        changes: [
          status,
          { field: "mentorProfileId", after: mentor.profile.id },
          {
            field: "extraReviews",
            before: String(run.extraReviews),
            after: String(run.extraReviews + 1),
          },
        ],
      });
    }, APPEAL_TX_OPTIONS);
    revalidatePath("/admin/projects");
    revalidatePath(`/learn/projects/${projectInstanceId}`);
    return { ok: true };
  });
