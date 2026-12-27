"use server";

import { revalidatePath } from "next/cache";

import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { ProgramCohortFullError, SeatEnrolledElsewhereError } from "@/lib/enterprise/fanout";
import { RosterError } from "@/lib/enterprise/roster";
import { createTrial, moveTrialStudents } from "@/lib/enterprise/trials";
import { ActionError, adminActionClient } from "@/lib/safe-action";
import {
  createTrialSchema,
  moveTrialStudentsSchema,
  trialLimitsSchema,
} from "@/lib/validation/enterprise";

/** Platform admin: give a college or company a free trial, within the limits in the settings. */
export const createFreeTrial = adminActionClient
  .inputSchema(createTrialSchema)
  .action(async ({ parsedInput, ctx }) => {
    const trial = await db.$transaction(async (tx) => {
      const created = await createTrial(tx, parsedInput);
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: created.organizationId,
        action: "license.trial.created",
        entityType: "OrgLicense",
        entityId: created.id,
        changes: [
          { field: "kind", after: created.kind },
          { field: "seats", after: String(created.seats) },
          { field: "endsAt", after: created.endsAt.toISOString() },
        ],
      });
      return created;
    });
    revalidatePath("/admin/licenses", "layout");
    return { licenseId: trial.id };
  });

/** Platform admin: seat a trial's students on the contract that follows it. */
export const moveStudentsToContract = adminActionClient
  .inputSchema(moveTrialStudentsSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { organizationId, ...result } = await moveTrialStudents(parsedInput).catch(
      (err: unknown) => {
        const known =
          err instanceof RosterError ||
          err instanceof ProgramCohortFullError ||
          err instanceof SeatEnrolledElsewhereError;
        throw known ? new ActionError(err.message) : err;
      },
    );
    await db.$transaction((tx) =>
      writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId,
        action: "license.trial.students_moved",
        entityType: "OrgLicense",
        entityId: parsedInput.trialId,
        changes: [
          { field: "toLicenseId", after: parsedInput.licenseId },
          { field: "moved", after: String(result.moved) },
          { field: "notMoved", after: String(result.notMoved) },
          { field: "inAnotherGroup", after: String(result.inAnotherGroup.length) },
        ],
      }),
    );
    revalidatePath("/admin/licenses", "layout");
    return result;
  });

/** Platform admin: the most students and days a free trial can have. Running trials are not changed. */
export const saveTrialLimits = adminActionClient
  .inputSchema(trialLimitsSchema)
  .action(async ({ parsedInput, ctx }) => {
    await db.$transaction(async (tx) => {
      const before = await tx.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
      await tx.platformSettings.update({ where: { id: 1 }, data: parsedInput });
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: "platform.trial_limits.saved",
        entityType: "PlatformSettings",
        entityId: "1",
        changes: (["trialMaxStudents", "trialMaxDays"] as const).map((field) => ({
          field,
          before: String(before[field]),
          after: String(parsedInput[field]),
        })),
      });
    });
    revalidatePath("/admin/company");
    return { ok: true };
  });
