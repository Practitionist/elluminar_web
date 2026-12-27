"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { chatsChanged } from "@/lib/chat/sync";
import { db } from "@/lib/db";
import { eventNoticeKey, queueEventEmail } from "@/lib/event-emails";
import { formatIstDate } from "@/lib/ist";
import {
  APPEAL_DECIDED,
  APPEAL_REQUESTED,
  appealBlocker,
  isHeldByStaff,
  loadVerdict,
  neverHandedIn,
  neverHandedInMessage,
} from "@/lib/learning/appeals";
import { defenseUsedUp, loadDefense } from "@/lib/learning/defense";
import { reviewDueAt } from "@/lib/learning/due-dates";
import {
  createPrimaryAssignment,
  FORMER_MENTOR_TITLE,
  mentorBlocker,
} from "@/lib/learning/mentor-assignments";
import { FEES_STAY } from "@/lib/learning/mentor-decisions";
import { hasOpenRefund, lockRun } from "@/lib/learning/project-runs";
import {
  fundReopening,
  lockRunForExtraReview,
  paymentSelect,
  reopeningFunding,
} from "@/lib/learning/reopen";
import { loadRunSteps } from "@/lib/learning/review-rounds";
import { notify } from "@/lib/notices";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { ActionError, adminActionClient, ownerActionClient } from "@/lib/safe-action";

const APPEAL_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };
const ALREADY_DECIDED = "This appeal was already decided. Reload the page.";

/** A student asks for a FAIL to be marked again by a different mentor, once, within the time allowed. */
export const requestAppeal = ownerActionClient
  .inputSchema(
    z.object({ projectRunId: z.uuid(), reason: z.string().trim().min(20).max(3000) }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, reason } = parsedInput;
    const userId = ctx.session.user.id;
    await db.$transaction(async (tx) => {
      await lockRun(tx, projectRunId);
      const run = await tx.projectRun.findFirst({
        where: { id: projectRunId, userId },
        select: {
          id: true,
          projectId: true,
          userId: true,
          status: true,
          sellerOrganizationId: true,
          orderItemId: true,
          projectVersionId: true,
          project: { select: { product: { select: { title: true } } } },
          ...paymentSelect,
        },
      });
      if (!run) throw new ActionError("Project not found.");
      const now = new Date();
      const verdict = await loadVerdict(tx, run.id);
      const blocked = appealBlocker(run, verdict, now);
      if (blocked || !verdict) throw new ActionError(blocked ?? "Project not found.");
      // As when it is accepted, so an appeal that could only be turned down is not taken.
      if (!(await reopeningFunding(tx, run, now))) {
        throw new ActionError(
          "What paid for this project was refunded or has ended, so its final marking can't be appealed.",
        );
      }
      if (await hasOpenRefund(tx, run.orderItemId)) {
        throw new ActionError(
          isHeldByStaff(verdict)
            ? "A refund of this project is open, and we decide that first. If it isn't sent, you can still appeal: the time until then doesn't count."
            : "You have a refund open for this project, and we decide that first. If it's declined, you can still appeal until your time to appeal ends.",
        );
      }
      const missing = neverHandedIn(await loadRunSteps(tx, run));
      if (missing.length > 0) throw new ActionError(neverHandedInMessage(missing));
      const appeal = await tx.verdictAppeal.create({
        data: { projectReviewId: verdict.id, reason },
        select: { id: true },
      });
      await notifyStaff(tx, {
        category: "PROJECT",
        title: "A student appealed a final marking",
        body: `“${run.project.product.title}”. Decide whether a different mentor marks it once more.`,
        actionUrl: "/admin/projects",
      });
      await writeAudit(tx, {
        actorId: userId,
        actorKind: "USER",
        organizationId: run.sellerOrganizationId,
        action: APPEAL_REQUESTED,
        entityType: "VerdictAppeal",
        entityId: appeal.id,
      });
    }, APPEAL_TX_OPTIONS);
    revalidatePath(`/learn/projects/${projectRunId}`);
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
    const actorId = ctx.session.user.id;
    const now = new Date();
    const appealed = await db.verdictAppeal.findUnique({
      where: { id: appealId },
      select: { projectReview: { select: { projectRunId: true } } },
    });
    if (!appealed) throw new ActionError("Appeal not found.");
    const { projectRunId } = appealed.projectReview;

    await db.$transaction(async (tx) => {
      const accepted = parsedInput.decision === "ACCEPTED" ? parsedInput : null;
      const { run, mentor } = await lockRunForExtraReview(
        tx,
        projectRunId,
        accepted?.mentorProfileId,
      );
      if (!run) throw new ActionError("Appeal not found.");
      if (run.userId === actorId) {
        throw new ActionError("Someone else on the team has to decide your own appeal.");
      }
      const verdict = await loadVerdict(tx, run.id);
      if (run.status !== "FAILED" || verdict?.appeal?.id !== appealId) {
        throw new ActionError(ALREADY_DECIDED);
      }
      // Whoever gave the marking can send it to someone else, but cannot turn down a complaint about it.
      if (!accepted && verdict.reviewerId === actorId) {
        throw new ActionError(
          "You gave this final marking, so you can't decline its appeal. Accept it, or ask someone else on the team to decide.",
        );
      }
      const decided = await tx.verdictAppeal.updateMany({
        where: { id: appealId, status: "OPEN" },
        data: {
          status: parsedInput.decision,
          decidedAt: now,
          decidedById: actorId,
          decisionNote: parsedInput.decision === "DECLINED" ? parsedInput.note : null,
        },
      });
      if (decided.count !== 1) throw new ActionError(ALREADY_DECIDED);
      await queueEventEmail(tx, "appeal-decided", appealId);
      const audit = {
        actorId,
        actorKind: "ADMIN" as const,
        organizationId: run.sellerOrganizationId,
        action: APPEAL_DECIDED,
        entityType: "VerdictAppeal",
        entityId: appealId,
      };
      const status = { field: "status", before: "OPEN", after: parsedInput.decision };

      if (!accepted) {
        await notify(tx, {
          userId: run.userId,
          kind: "result",
          category: "PROJECT",
          title: "Your appeal was declined",
          body: `The final marking of “${run.project.product.title}” stands. The reason is on the project page.`,
          actionUrl: `/learn/projects/${run.id}`,
          dedupeKey: eventNoticeKey("appeal-decided", appealId),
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
      await fundReopening(tx, run, now);
      if (await hasOpenRefund(tx, run.orderItemId)) {
        throw new ActionError("The student has a refund open for this project. Decide it first.");
      }
      // Without a passed defense the new marking could only be a FAIL, so the different mentor holds one first.
      const defense = await loadDefense(tx, run.id);
      const extraDefenses = run.extraDefenses + (defenseUsedUp(defense) ? 1 : 0);
      const defenseFirst = defense.needed && !defense.passed;
      const reviewed = (await loadRunSteps(tx, run)).filter((s) => s.isReviewCheckpoint);
      const reopened = await tx.projectRun.updateMany({
        where: { id: run.id, status: "FAILED", extraReviews: run.extraReviews },
        data: {
          status: "IN_PROGRESS",
          extraReviews: run.extraReviews + 1,
          extraDefenses,
          completedAt: null,
          finalScoreBps: null,
          finalMarkingDueAt: reviewDueAt(now),
        },
      });
      if (reopened.count !== 1) {
        throw new ActionError("The project changed meanwhile. Reload and retry.");
      }
      // The student cannot hand in again, so the latest work of each step is judged as it is, also when
      // it was sent back or was still waiting for its step review.
      await tx.stepSubmission.updateMany({
        where: {
          id: { in: reviewed.flatMap((s) => (s.latest ? [s.latest.id] : [])) },
          status: { in: ["IN_REVIEW", "CHANGES_REQUESTED"] },
        },
        data: { status: "SUBMITTED" },
      });
      const former = await tx.mentorAssignment.findMany({
        where: { projectRunId: run.id, unassignedAt: null },
        select: { mentorProfileId: true, mentorProfile: { select: { userId: true } } },
      });
      await tx.mentorAssignment.updateMany({
        where: { projectRunId: run.id, unassignedAt: null },
        data: { unassignedAt: now },
      });
      await createPrimaryAssignment(tx, {
        projectRunId: run.id,
        mentorProfileId: mentor.profile.id,
        project: run.project,
        assignedById: actorId,
      });
      await notify(tx, [
        {
          userId: run.userId,
          kind: "result",
          category: "PROJECT",
          title: "Your appeal was accepted",
          body: `A different mentor will mark “${run.project.product.title}” once more, as you handed it in.${defenseFirst ? " First they hold one more live defense with you." : ""} That result is final.`,
          actionUrl: `/learn/projects/${run.id}`,
          dedupeKey: eventNoticeKey("appeal-decided", appealId),
        },
        {
          userId: mentor.profile.userId,
          kind: "mentor-work",
          category: "MENTOR",
          title: "A project to mark after an appeal",
          body: `Give “${run.project.product.title}” a new final marking. The student can't change the work meanwhile. ${defenseFirst ? "First hold a live defense: please set a time for it" : "Please give it"} by ${formatIstDate(reviewDueAt(now))}.`,
          actionUrl: `/mentor/instances/${run.id}`,
        },
        ...former
          .filter((a) => a.mentorProfileId !== mentor.profile.id)
          .map((a) => ({
            userId: a.mentorProfile.userId,
            kind: "mentor-work" as const,
            category: "MENTOR" as const,
            title: FORMER_MENTOR_TITLE,
            body: `The student appealed the final marking of “${run.project.product.title}”, and a different mentor marks it once more. ${FEES_STAY}`,
            actionUrl: "/mentor",
          })),
      ]);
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
          ...(extraDefenses > run.extraDefenses
            ? [
                {
                  field: "extraDefenses",
                  before: String(run.extraDefenses),
                  after: String(extraDefenses),
                },
              ]
            : []),
        ],
      });
    }, APPEAL_TX_OPTIONS);
    chatsChanged({ projectRunId });
    revalidatePath("/admin/projects");
    revalidatePath(`/learn/projects/${projectRunId}`);
    return { ok: true };
  });
