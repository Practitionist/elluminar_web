"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { tellClassChange, whileJoining } from "@/lib/class-changes";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import {
  callsWith,
  currentCall,
  kickoffCalls,
  plannedCall,
  setOutcome,
} from "@/lib/learning/calls";
import { addDays, giveMissedKickoffBack, takeKickoffDaysBack } from "@/lib/learning/due-dates";
import {
  earlierCorrection,
  heldKickoffSelect,
  kickoffManagerWhere,
  kickoffMentorWhere,
  promisedKickoffAt,
  refundHeldKickoff,
} from "@/lib/learning/kickoff";
import { kickoffState, outcomeBlocker } from "@/lib/learning/kickoff-call";
import {
  hasOpenRefund,
  isBeforeCall,
  isStartedRun,
  lockRun,
  runStateSelect,
} from "@/lib/learning/project-runs";
import { meetingLinkSchema } from "@/lib/meeting-link";
import { notify } from "@/lib/notices";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { sendChangeNow } from "@/lib/reminders";
import { ActionError, authActionClient } from "@/lib/safe-action";
import { KICKOFF_OUTCOMES, kickoffOutcomeSchema } from "@/lib/validation/mentor";

/** The kickoff call. Its assigned mentor and staff use the same actions; everyone else finds no project. */

const KICKOFF_REPORTED = "project.kickoff.reported";

const NOT_YOURS = "There is no project in progress here that you can arrange the kickoff of.";

function refresh(projectRunId: string) {
  revalidatePath("/admin/projects");
  revalidatePath(`/learn/projects/${projectRunId}`);
  revalidatePath(`/mentor/instances/${projectRunId}`);
}

/**
 * Gives the kickoff a meeting link, or replaces it. It moves nothing, so an open refund does not stop
 * it. The audit log says that the link changed, not what it is.
 */
export const setKickoffLink = authActionClient
  .inputSchema(z.object({ projectRunId: z.uuid(), joinUrl: meetingLinkSchema }))
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, joinUrl } = parsedInput;
    const { user } = ctx.session;
    const isStaff = isPlatformAdmin(user.role);
    const change = await db.$transaction(async (tx) => {
      await lockRun(tx, projectRunId);
      const run = await tx.projectRun.findFirst({
        where: { id: projectRunId, ...kickoffManagerWhere({ id: user.id, isStaff }) },
        select: {
          id: true,
          userId: true,
          sellerOrganizationId: true,
          status: true,
          mentorKickoffAt: true,
          project: { select: { product: { select: { title: true } } } },
          mentorAssignments: {
            where: kickoffMentorWhere(),
            select: { id: true, kickoffUrl: true },
          },
        },
      });
      if (!run || !isStartedRun(run.status)) throw new ActionError(NOT_YOURS);
      const assignment = run.mentorAssignments[0];
      if (!assignment) {
        throw new ActionError("Assign a mentor first. The meeting link belongs to the mentor.");
      }
      if (kickoffState(run, new Date()) === "over") {
        throw new ActionError("The kickoff is over, so its link can't be changed.");
      }
      const before = assignment.kickoffUrl;
      if (before === joinUrl) return null;
      const saved = await tx.mentorAssignment.updateMany({
        where: { id: assignment.id, unassignedAt: null, kickoffUrl: before },
        data: { kickoffUrl: joinUrl },
      });
      if (saved.count !== 1) {
        throw new ActionError("The project changed meanwhile. Reload and retry.");
      }
      await tx.liveSession.updateMany({
        where: { projectRunId: run.id, purpose: "KICKOFF", mentorAssignmentId: assignment.id, outcome: null },
        data: { joinUrl },
      });
      await writeAudit(tx, {
        actorId: user.id,
        actorKind: isStaff ? "ADMIN" : "USER",
        organizationId: run.sellerOrganizationId,
        action: "project.kickoff.link_set",
        entityType: "ProjectRun",
        entityId: run.id,
        changes: [{ field: "kickoffLink", before: before ? "set" : null, after: before ? "replaced" : "set" }],
      });
      // Someone may be waiting in the old meeting.
      if (!before || !run.mentorKickoffAt) return null;
      return tellClassChange(tx, { id: run.id, startsAt: whileJoining(run.mentorKickoffAt) }, [
        {
          userId: run.userId,
          category: "PROJECT",
          title: "Your kickoff has a new meeting link",
          body: `The time is still ${formatIstDateTime(run.mentorKickoffAt)}. Join from your project page, not from an old meeting.`,
          actionUrl: `/learn/projects/${run.id}`,
        },
      ]);
    });
    sendChangeNow(change);
    refresh(projectRunId);
    return { ok: true };
  });

/**
 * Records what happened at the kickoff. The mentor on duty at its time reports once; staff can report
 * for them or correct it. A mentor's absence opens the full refund and closes the work until a new kickoff is
 * HELD (`mentorMissedKickoff`); a student's changes neither. No report pays or takes back a fee. It waits while a
 * refund is open, so that request is decided on what was on record when the student asked.
 */
export const recordKickoffOutcome = authActionClient
  .inputSchema(z.object({ projectRunId: z.uuid(), outcome: kickoffOutcomeSchema }))
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, outcome } = parsedInput;
    const { user } = ctx.session;
    const isStaff = isPlatformAdmin(user.role);
    const now = new Date();
    await db.$transaction(async (tx) => {
      await lockRun(tx, projectRunId);
      const run = await tx.projectRun.findFirst({
        where: { id: projectRunId, ...kickoffManagerWhere({ id: user.id, isStaff }) },
        select: {
          ...runStateSelect,
          id: true,
          userId: true,
          sellerOrganizationId: true,
          dueAt: true,
          orderItemId: true,
          ...heldKickoffSelect,
          project: { select: { product: { select: { title: true } } } },
        },
      });
      if (!run || !isStartedRun(run.status)) throw new ActionError(NOT_YOURS);
      if (await hasOpenRefund(tx, run.orderItemId)) {
        throw new ActionError(
          "The student has a refund open for this project. Decide it first. If the report would change what they get back, reject the request, record the report and ask them to request it again.",
        );
      }
      const calls = await kickoffCalls(tx, run);
      const beforeCall = isBeforeCall(run, now);
      // Before the coming call, staff can only mean the missed one that it replaces.
      const earlier = isStaff && beforeCall ? earlierCorrection(run, outcome) : null;
      if (earlier?.was === "MENTOR_ABSENT") {
        if (callsWith(calls, "MENTOR_ABSENT").length > 1) {
          throw new ActionError(
            "The mentor was reported absent more than once, so it isn't clear which report is wrong.",
          );
        }
      }
      const blocked = earlier
        ? null
        : outcomeBlocker({ mentorKickoffAt: run.mentorKickoffAt, beforeCall }, outcome, now);
      if (blocked) throw new ActionError(blocked);
      if (!isStaff) {
        if (run.kickoffOutcome) {
          throw new ActionError("The kickoff is already reported. Contact our team to correct it.");
        }
        const onDuty = await tx.mentorAssignment.count({
          where: {
            projectRunId: run.id,
            ...kickoffMentorWhere(user.id),
            assignedAt: { lte: run.mentorKickoffAt! },
          },
        });
        if (onDuty === 0) {
          throw new ActionError("You became the mentor after the kickoff. Our team reports on it.");
        }
        // The student could not join, so it would cost them their free call for nothing.
        if (
          outcome === "STUDENT_ABSENT" &&
          refundHeldKickoff(run, run.orderItem?.refunds ?? [], run.projectReviews)
        ) {
          throw new ActionError(
            "Nobody could join this kickoff, because a refund was being decided. Our team sets a new time.",
          );
        }
        // It opens the full refund, so after a paid review a mentor cannot do that alone.
        if (outcome === "MENTOR_ABSENT") {
          const reviewed = await tx.projectReview.count({
            where: {
              projectRunId: run.id,
              kind: { not: "AI_FIRST_PASS" },
              status: "COMPLETED",
            },
          });
          if (reviewed > 0) {
            throw new ActionError(
              "A review has been given since the kickoff. Contact our team if you were not there.",
            );
          }
        }
      }
      if (!earlier && run.kickoffOutcome === outcome) throw new ActionError("That is already on record.");
      const next = earlier ? promisedKickoffAt(run, calls) : null;
      // Only the record of days given back moves the date, so a day is never counted twice.
      const actor = { userId: user.id, kind: "ADMIN" as const };
      const days = !earlier
        ? 0
        : earlier.days < 0
          ? -(await takeKickoffDaysBack(tx, run, actor, now))
          : next
            ? await giveMissedKickoffBack(tx, run, earlier.missedAt, next, actor, now)
            : 0;
      const dueAt = run.dueAt && addDays(run.dueAt, days);
      const saved = await tx.projectRun.updateMany({
        where: {
          id: run.id,
          status: run.status,
          kickoffOutcome: run.kickoffOutcome,
          mentorKickoffAt: run.mentorKickoffAt,
          mentorMissedKickoffAt: run.mentorMissedKickoffAt,
          studentMissedKickoffAt: run.studentMissedKickoffAt,
        },
        data: earlier
          ? { ...earlier.data, dueAt }
          : { kickoffOutcome: outcome },
      });
      if (saved.count !== 1) {
        throw new ActionError("The project changed meanwhile. Reload and retry.");
      }
      const by = { userId: user.id, at: now };
      const reported = earlier ? callsWith(calls, earlier.was).at(-1) : currentCall(calls);
      if (reported) await setOutcome(tx, reported, outcome, by);
      // The missed one was held after all, so the new one is off.
      const planned = plannedCall(calls);
      if (earlier && outcome === "HELD" && planned) await setOutcome(tx, planned, "CANCELLED", by);
      await writeAudit(tx, {
        actorId: user.id,
        actorKind: isStaff ? "ADMIN" : "USER",
        organizationId: run.sellerOrganizationId,
        action: KICKOFF_REPORTED,
        entityType: "ProjectRun",
        entityId: run.id,
        changes: earlier
          ? [{ field: "earlierKickoffOutcome", before: earlier.was, after: outcome }]
          : [{ field: "kickoffOutcome", before: run.kickoffOutcome, after: outcome }],
      });
      const paid = (run.orderItem?.totalMinor ?? 0n) > 0n;
      const whatNow = {
        HELD: "",
        STUDENT_ABSENT: run.studentMissedKickoffAt
          ? " You have already had your one free new call."
          : ` You get one free new call, and your mentor or our team sets the time. Your due date${paid ? " and your refund" : ""} stay as they are.`,
        MENTOR_ABSENT: ` We're sorry. You'll get a new call, and your due date moves by the time you lose. Work waits until it has been held.${paid ? " Until then you can ask for a full refund." : ""}`,
      }[outcome];
      // The coming call is set already, so what it is for has changed.
      const correction = {
        HELD: " So the new call is off.",
        STUDENT_ABSENT: " The new call that is set is your one free one.",
        MENTOR_ABSENT: whatNow,
      }[outcome];
      const news = earlier
        ? `${correction}${dueAt ? ` Your due date is now ${formatIstDate(dueAt)}.` : ""}`
        : whatNow;
      await notify(tx, {
        userId: run.userId,
        kind: "project-change",
        category: "PROJECT",
        title: outcome === "HELD" ? "Your kickoff is on record" : "Your kickoff did not take place",
        body: `On record for “${run.project.product.title}”: ${KICKOFF_OUTCOMES[outcome].toLowerCase()}.${news} If that isn't right, contact support.`,
        actionUrl: `/learn/projects/${run.id}`,
      });
      if (outcome !== "HELD" && !isStaff) {
        await notifyStaff(tx, {
          category: "MENTOR",
          title: "A kickoff did not take place",
          body: `“${run.project.product.title}”: ${KICKOFF_OUTCOMES[outcome].toLowerCase()}. Check that a new time is set.`,
          actionUrl: "/admin/projects",
        });
      }
    });
    refresh(projectRunId);
    return { ok: true };
  });
