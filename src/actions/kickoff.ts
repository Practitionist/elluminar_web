"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { db } from "@/lib/db";
import { formatIstDateTime } from "@/lib/ist";
import { giveMissedKickoffBack } from "@/lib/learning/due-dates";
import { kickoffManagerWhere, kickoffMentorWhere, promisedKickoffAt } from "@/lib/learning/kickoff";
import { kickoffState, outcomeBlocker } from "@/lib/learning/kickoff-call";
import {
  DAY_MS,
  hasOpenRefund,
  isBeforeCall,
  isStartedRun,
  lockRun,
  mentorMissedKickoff,
  runStateSelect,
} from "@/lib/learning/project-runs";
import { meetingLinkSchema } from "@/lib/meeting-link";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { ActionError, authActionClient } from "@/lib/safe-action";
import { KICKOFF_OUTCOMES, kickoffOutcomeSchema } from "@/lib/validation/mentor";

/** The kickoff call. Its assigned mentor and staff use the same actions; everyone else finds no project. */

const NOT_YOURS = "There is no project in progress here that you can arrange the kickoff of.";

function refresh(projectInstanceId: string) {
  revalidatePath("/admin/projects");
  revalidatePath(`/learn/projects/${projectInstanceId}`);
  revalidatePath(`/mentor/instances/${projectInstanceId}`);
}

/**
 * Gives the kickoff a meeting link, or replaces it. It moves nothing, so an open refund does not stop
 * it. The audit log says that the link changed, not what it is.
 */
export const setKickoffLink = authActionClient
  .inputSchema(z.object({ projectInstanceId: z.uuid(), joinUrl: meetingLinkSchema }))
  .action(async ({ parsedInput, ctx }) => {
    const { projectInstanceId, joinUrl } = parsedInput;
    const { user } = ctx.session;
    const isStaff = isPlatformAdmin(user.role);
    await db.$transaction(async (tx) => {
      await lockRun(tx, projectInstanceId);
      const run = await tx.projectInstance.findFirst({
        where: { id: projectInstanceId, ...kickoffManagerWhere({ id: user.id, isStaff }) },
        select: {
          id: true,
          userId: true,
          organizationId: true,
          status: true,
          mentorKickoffAt: true,
          project: { select: { title: true } },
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
      if (before === joinUrl) return;
      const saved = await tx.mentorAssignment.updateMany({
        where: { id: assignment.id, unassignedAt: null, kickoffUrl: before },
        data: { kickoffUrl: joinUrl },
      });
      if (saved.count !== 1) {
        throw new ActionError("The project changed meanwhile. Reload and retry.");
      }
      await writeAudit(tx, {
        actorUserId: user.id,
        actorKind: isStaff ? "ADMIN" : "USER",
        organizationId: run.organizationId,
        action: "project.kickoff.link_set",
        entityType: "ProjectInstance",
        entityId: run.id,
        changes: [{ field: "kickoffLink", before: before ? "set" : null, after: before ? "replaced" : "set" }],
      });
      // Someone may be waiting in the old meeting.
      if (before && run.mentorKickoffAt) {
        await tx.notification.create({
          data: {
            userId: run.userId,
            category: "PROJECT",
            title: "Your kickoff has a new meeting link",
            body: `The time is still ${formatIstDateTime(run.mentorKickoffAt)}. Join from your project page, not from an old meeting.`,
            actionUrl: `/learn/projects/${run.id}`,
          },
        });
      }
    });
    refresh(projectInstanceId);
    return { ok: true };
  });

/**
 * Records what happened at the kickoff. The mentor on duty at its time reports once; staff can report
 * for them or correct it. A mentor's absence opens the full refund and closes the work until a new kickoff is
 * HELD (`mentorMissedKickoff`); a student's changes neither. No report pays or takes back a fee. It waits while a
 * refund is open, so that request is decided on what was on record when the student asked.
 */
export const recordKickoffOutcome = authActionClient
  .inputSchema(z.object({ projectInstanceId: z.uuid(), outcome: kickoffOutcomeSchema }))
  .action(async ({ parsedInput, ctx }) => {
    const { projectInstanceId, outcome } = parsedInput;
    const { user } = ctx.session;
    const isStaff = isPlatformAdmin(user.role);
    const now = new Date();
    await db.$transaction(async (tx) => {
      await lockRun(tx, projectInstanceId);
      const run = await tx.projectInstance.findFirst({
        where: { id: projectInstanceId, ...kickoffManagerWhere({ id: user.id, isStaff }) },
        select: {
          ...runStateSelect,
          id: true,
          userId: true,
          organizationId: true,
          dueAt: true,
          orderItemId: true,
          orderItem: { select: { totalMinor: true } },
          project: { select: { title: true } },
        },
      });
      if (!run || !isStartedRun(run.status)) throw new ActionError(NOT_YOURS);
      if (await hasOpenRefund(tx, run.orderItemId)) {
        throw new ActionError(
          "The student has a refund open for this project. Decide it first. If the report would change what they get back, reject the request, record the report and ask them to request it again.",
        );
      }
      const beforeCall = isBeforeCall(run, now);
      // Staff learnt that the mentor, not the student, missed the kickoff that the coming one replaces.
      const earlier =
        isStaff && beforeCall && outcome === "MENTOR_ABSENT" && !mentorMissedKickoff(run)
          ? run.studentMissedKickoffAt
          : null;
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
            projectInstanceId: run.id,
            ...kickoffMentorWhere(user.id),
            assignedAt: { lte: run.mentorKickoffAt! },
          },
        });
        if (onDuty === 0) {
          throw new ActionError("You became the mentor after the kickoff. Our team reports on it.");
        }
      }
      if (!earlier && run.kickoffOutcome === outcome) throw new ActionError("That is already on record.");
      const next = earlier ? await promisedKickoffAt(tx, run) : null;
      const actor = { userId: user.id, kind: "ADMIN" as const };
      const days = next ? await giveMissedKickoffBack(tx, run, earlier, next, actor, now) : 0;
      const saved = await tx.projectInstance.updateMany({
        where: {
          id: run.id,
          status: run.status,
          kickoffOutcome: run.kickoffOutcome,
          studentMissedKickoffAt: run.studentMissedKickoffAt,
        },
        data: earlier
          ? {
              mentorMissedKickoffAt: earlier,
              studentMissedKickoffAt: null,
              // The new time was set without giving the lost days back.
              dueAt: run.dueAt && new Date(run.dueAt.getTime() + days * DAY_MS),
            }
          : { kickoffOutcome: outcome },
      });
      if (saved.count !== 1) {
        throw new ActionError("The project changed meanwhile. Reload and retry.");
      }
      await writeAudit(tx, {
        actorUserId: user.id,
        actorKind: isStaff ? "ADMIN" : "USER",
        organizationId: run.organizationId,
        action: "project.kickoff.reported",
        entityType: "ProjectInstance",
        entityId: run.id,
        changes: earlier
          ? [{ field: "earlierKickoffOutcome", before: "STUDENT_ABSENT", after: outcome }]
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
      await tx.notification.create({
        data: {
          userId: run.userId,
          category: "PROJECT",
          title: outcome === "HELD" ? "Your kickoff is on record" : "Your kickoff did not take place",
          body: `On record for “${run.project.title}”: ${KICKOFF_OUTCOMES[outcome].toLowerCase()}.${whatNow} If that isn't right, contact support.`,
          actionUrl: `/learn/projects/${run.id}`,
        },
      });
      if (outcome !== "HELD" && !isStaff) {
        await notifyStaff(tx, {
          category: "MENTOR",
          title: "A kickoff did not take place",
          body: `“${run.project.title}”: ${KICKOFF_OUTCOMES[outcome].toLowerCase()}. Check that a new time is set.`,
          actionUrl: "/admin/projects",
        });
      }
    });
    refresh(projectInstanceId);
    return { ok: true };
  });
