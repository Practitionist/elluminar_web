"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import { appealBeingMarked } from "@/lib/learning/appeals";
import {
  addDays,
  capToFunding,
  DUE_DATE_EXTENDED,
  DUE_DATE_SET_BY_STAFF,
  EXTENSION_DAYS,
  extensionBlocker,
  extensionSelect,
  extensionUsed,
  fundingSelect,
  giveWaitingBack,
  recordTimeGiven,
} from "@/lib/learning/due-dates";
import {
  hasOpenRefund,
  isStartedRun,
  lockRun,
  runStateSelect,
  vacantSince,
  workNotOpenReason,
} from "@/lib/learning/project-runs";
import { loadRunSteps, readyForFinalMarking } from "@/lib/learning/review-rounds";
import { notify } from "@/lib/notices";
import { ActionError, adminActionClient, ownerActionClient } from "@/lib/safe-action";

const CHANGED = "The project changed meanwhile. Reload and retry.";

const select = {
  ...runStateSelect,
  ...fundingSelect,
  id: true,
  userId: true,
  sellerOrganizationId: true,
  projectVersionId: true,
  orderItemId: true,
  dueAt: true,
  ...extensionSelect,
  project: { select: { product: { select: { title: true } } } },
  mentorAssignments: {
    select: {
      role: true,
      unassignedAt: true,
      mentorProfile: { select: { userId: true } },
    },
  },
} satisfies Prisma.ProjectRunSelect;

function refresh(projectRunId: string) {
  revalidatePath("/admin/projects");
  revalidatePath(`/learn/projects/${projectRunId}`);
  revalidatePath(`/mentor/instances/${projectRunId}`);
}

/**
 * A student adds 14 days to the due date, once per project, or fewer when the licence that pays ends before that.
 * It changes nothing about refunds.
 */
export const extendDueDate = ownerActionClient
  .inputSchema(z.object({ projectRunId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId } = parsedInput;
    const userId = ctx.session.user.id;
    const now = new Date();
    const newDueAt = await db.$transaction(async (tx) => {
      await lockRun(tx, projectRunId);
      const run = await tx.projectRun.findFirst({
        where: { id: projectRunId, userId },
        select,
      });
      if (!run) throw new ActionError("Project not found.");
      const steps = await loadRunSteps(tx, run);
      const blocked = extensionBlocker(
        {
          ...run,
          extensionUsed: extensionUsed(run),
          notOpen: workNotOpenReason(run, now),
          vacant: vacantSince(run) !== null,
          refundOpen: await hasOpenRefund(tx, run.orderItemId),
          markedAgain: (await appealBeingMarked(tx, run.id)) !== null,
          allDone: readyForFinalMarking(steps),
        },
        now,
      );
      if (blocked || !run.dueAt) throw new ActionError(blocked ?? CHANGED);
      const next = capToFunding(run, run.dueAt, addDays(run.dueAt, EXTENSION_DAYS), now);
      // Refused before anything is written, so the extension is not used up.
      if (next.blocked !== null) throw new ActionError(next.blocked);
      const { dueAt } = next;
      const extended = await tx.projectRun.updateMany({
        where: { id: run.id, userId, status: run.status, dueAt: run.dueAt },
        data: { dueAt },
      });
      if (extended.count !== 1) throw new ActionError(CHANGED);
      await recordTimeGiven(tx, {
        projectRunId: run.id,
        reason: "STUDENT_EXTENSION",
        from: run.dueAt,
        to: dueAt,
        givenById: userId,
      });
      const mentor = run.mentorAssignments.find((a) => a.role === "PRIMARY" && !a.unassignedAt);
      if (mentor) {
        await notify(tx, {
          userId: mentor.mentorProfile.userId,
          kind: "mentor-work",
          category: "MENTOR",
          title: "A student took more time",
          body: `“${run.project.product.title}” is now due on ${formatIstDate(dueAt)}. The student used their one extension.`,
          actionUrl: `/mentor/instances/${run.id}`,
        });
      }
      await writeAudit(tx, {
        actorId: userId,
        actorKind: "USER",
        organizationId: run.sellerOrganizationId,
        action: DUE_DATE_EXTENDED,
        entityType: "ProjectRun",
        entityId: run.id,
        changes: [
          { field: "dueAt", before: run.dueAt.toISOString(), after: dueAt.toISOString() },
        ],
      });
      return dueAt;
    });
    refresh(projectRunId);
    return { dueOn: formatIstDate(newDueAt) };
  });

/**
 * Staff add days, counted from the due date or, once it has passed, from today. Days the student already waited
 * for a review or a mentor are added to the date first, so they are not given again later.
 */
export const addProjectTime = adminActionClient
  .inputSchema(
    z.object({
      projectRunId: z.uuid(),
      days: z.number().int().min(1).max(90),
      /** The due date staff saw, so two clicks add the days once. */
      dueAt: z.coerce.date(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, days } = parsedInput;
    const now = new Date();
    await db.$transaction(async (tx) => {
      await lockRun(tx, projectRunId);
      const run = await tx.projectRun.findUnique({ where: { id: projectRunId }, select });
      if (!run?.dueAt || !isStartedRun(run.status)) {
        throw new ActionError("Only a project in progress can get more time.");
      }
      if (run.userId === ctx.session.user.id) {
        throw new ActionError("Someone else on the team has to add time to your own project.");
      }
      if (run.dueAt.getTime() !== parsedInput.dueAt.getTime()) {
        throw new ActionError("The due date changed meanwhile. Reload the page.");
      }
      if (await hasOpenRefund(tx, run.orderItemId)) {
        throw new ActionError("The student has a refund open for this project. Decide it first.");
      }
      const notOpen = workNotOpenReason(run, now);
      if (notOpen) throw new ActionError(notOpen);
      const actor = { userId: ctx.session.user.id, kind: "ADMIN" as const };
      const owed = addDays(run.dueAt, await giveWaitingBack(tx, run, actor, now));
      const next = capToFunding(run, owed, addDays(owed > now ? owed : now, days), now);
      if (next.blocked !== null) throw new ActionError(next.blocked);
      const { dueAt } = next;
      const moved = await tx.projectRun.updateMany({
        where: { id: run.id, status: run.status, dueAt: run.dueAt },
        data: { dueAt },
      });
      if (moved.count !== 1) throw new ActionError(CHANGED);
      await recordTimeGiven(tx, {
        projectRunId: run.id,
        reason: "STAFF",
        from: owed,
        to: dueAt,
        givenById: actor.userId,
      });
      await notify(tx, {
        userId: run.userId,
        kind: "project-change",
        category: "PROJECT",
        title: "You have more time",
        body: `Our team gave you more time for “${run.project.product.title}”. It is now due on ${formatIstDate(dueAt)}.`,
        actionUrl: `/learn/projects/${run.id}`,
      });
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: run.sellerOrganizationId,
        action: DUE_DATE_SET_BY_STAFF,
        entityType: "ProjectRun",
        entityId: run.id,
        changes: [
          { field: "dueAt", before: run.dueAt.toISOString(), after: dueAt.toISOString() },
        ],
      });
    });
    refresh(projectRunId);
    return { ok: true };
  });
