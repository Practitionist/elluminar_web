"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { db } from "@/lib/db";
import { formatIstDateTime } from "@/lib/ist";
import { kickoffManagerWhere, kickoffMentorWhere } from "@/lib/learning/kickoff";
import { kickoffState, outcomeBlocker } from "@/lib/learning/kickoff-call";
import {
  isBeforeKickoff,
  isStartedRun,
  lockRun,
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
 * for them or correct it. It is only a record: refunds, fees, the due date and the work stay as they are.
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
          kickoffOutcome: true,
          project: { select: { title: true } },
        },
      });
      if (!run || !isStartedRun(run.status)) throw new ActionError(NOT_YOURS);
      const blocked = outcomeBlocker(
        { mentorKickoffAt: run.mentorKickoffAt, beforeKickoff: isBeforeKickoff(run, now) },
        outcome,
        now,
      );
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
      if (run.kickoffOutcome === outcome) throw new ActionError("That is already on record.");
      const saved = await tx.projectInstance.updateMany({
        where: { id: run.id, status: run.status, kickoffOutcome: run.kickoffOutcome },
        data: { kickoffOutcome: outcome },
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
        changes: [{ field: "kickoffOutcome", before: run.kickoffOutcome, after: outcome }],
      });
      await tx.notification.create({
        data: {
          userId: run.userId,
          category: "PROJECT",
          title: outcome === "HELD" ? "Your kickoff is on record" : "Your kickoff did not take place",
          body: `On record for “${run.project.title}”: ${KICKOFF_OUTCOMES[outcome].toLowerCase()}. If that isn't right, contact support.`,
          actionUrl: `/learn/projects/${run.id}`,
        },
      });
      if (outcome !== "HELD" && !isStaff) {
        await notifyStaff(tx, {
          category: "MENTOR",
          title: "A kickoff did not take place",
          body: `“${run.project.title}”: ${KICKOFF_OUTCOMES[outcome].toLowerCase()}. Agree with both what happens next.`,
          actionUrl: "/admin/projects",
        });
      }
    });
    refresh(projectInstanceId);
    return { ok: true };
  });
