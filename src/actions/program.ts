"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { LISTED_WHERE } from "@/lib/catalog-visibility";
import {
  isProjectComingSoon,
  PROJECT_COMING_SOON_MESSAGE,
} from "@/lib/commerce/project-availability";
import { db } from "@/lib/db";
import {
  canBeInContract,
  contractItemSelect,
  outsideItemMessage,
} from "@/lib/enterprise/contract-items";
import {
  GroupMoveError,
  enrollSeatsInProgramGroup,
  moveSeatToProgramGroup,
  ProgramGroupFullError,
  SeatEnrolledElsewhereError,
} from "@/lib/enterprise/fanout";
import { lockAndCheckProgramFrozen, PROGRAM_FROZEN_MESSAGE } from "@/lib/enterprise/program-freeze";
import { validateUnlockEdge } from "@/lib/enterprise/unlock";
import { differs, noteChange } from "@/lib/moderation";
import { ActionError, tenantActionClient } from "@/lib/safe-action";
import {
  bulkEnrollSchema,
  moveSeatSchema,
  programItemSchema,
  setUnlockRuleSchema,
  upsertProgramGroupSchema,
  upsertProgramSchema,
} from "@/lib/validation/enterprise";
import { slugSchema } from "@/lib/validation/tenant";

const orgAdminClient = tenantActionClient("programs.edit");

async function assertProgramInTenant(programId: string, organizationId: string) {
  const program = await db.program.findFirst({ where: { id: programId, organizationId } });
  if (!program) {
    throw new ActionError("Program not found.");
  }
  return program;
}

/**
 * Runs one change to a programme's items. Refused while the items are frozen by a licence
 * (`program-freeze.ts`), except for platform staff, whose change is then written to the audit log.
 */
async function editProgramItems(
  ctx: {
    tenant: { id: string };
    session: { user: { id: string; role?: string | null } };
  },
  programId: string,
  edit: (
    tx: Prisma.TransactionClient,
  ) => Promise<{ field: string; before?: string | null; after?: string | null }>,
) {
  await db.$transaction(async (tx) => {
    const frozen = await lockAndCheckProgramFrozen(tx, ctx.tenant.id, programId);
    if (frozen && !isPlatformAdmin(ctx.session.user.role)) {
      throw new ActionError(PROGRAM_FROZEN_MESSAGE);
    }
    const change = await edit(tx);
    if (!frozen) return;
    await writeAudit(tx, {
      actorId: ctx.session.user.id,
      actorKind: "ADMIN",
      organizationId: ctx.tenant.id,
      action: "program.items.changed_while_licensed",
      entityType: "Program",
      entityId: programId,
      changes: [change],
    });
  });
}

export const upsertProgram = orgAdminClient
  .inputSchema(upsertProgramSchema)
  .action(async ({ parsedInput, ctx }) => {
    // undefined = leave the program's template untouched on update (the edit
    // form doesn't send it); null = explicit clear; string = set.
    let templateId = parsedInput.certificateTemplateId;
    // Platform-wide templates (no tenant) may be attached by anyone; another
    // tenant's template may not even be referenced.
    let ownsTemplate = false;
    if (templateId) {
      const template = await db.certificateTemplate.findFirst({
        where: {
          id: templateId,
          OR: [{ organizationId: ctx.tenant.id }, { organizationId: null }],
        },
        select: { organizationId: true },
      });
      if (!template) throw new ActionError("Certificate template not found.");
      ownsTemplate = template.organizationId === ctx.tenant.id;
    }
    // Convenience: naming a co-brand partner creates/updates a PROGRAM template.
    // Only a template this tenant owns is ever written — a platform-wide one is
    // shared, so co-branding falls back to the tenant's own PROGRAM template.
    if (parsedInput.coBrandPartnerName) {
      const existing = await db.certificateTemplate.findFirst({
        where:
          templateId && ownsTemplate
            ? { id: templateId, organizationId: ctx.tenant.id }
            : { organizationId: ctx.tenant.id, kind: "PROGRAM" },
      });
      const { coBrandPartnerName } = parsedInput;
      const template = await db.$transaction(async (tx) => {
        const saved = existing
          ? await tx.certificateTemplate.update({
              where: { id: existing.id, organizationId: ctx.tenant.id },
              data: { coBrandPartnerName },
            })
          : await tx.certificateTemplate.create({
              data: {
                organizationId: ctx.tenant.id,
                kind: "PROGRAM",
                name: `${ctx.tenant.displayName} co-branded`,
                layout: "LANDSCAPE_A4",
                heading: "Program Certificate",
                coBrandPartnerName,
              },
            });
        await noteChange(tx, {
          organizationId: ctx.tenant.id,
          actorId: ctx.session.user.id,
          item: null,
          kinds: differs(existing?.coBrandPartnerName, coBrandPartnerName) ? ["PARTNER_NAME"] : [],
        });
        return saved;
      });
      templateId = template.id;
    }

    let programId = parsedInput.programId;
    if (programId) {
      const { count } = await db.program.updateMany({
        where: { id: programId, organizationId: ctx.tenant.id },
        data: {
          title: parsedInput.title,
          slug: parsedInput.slug,
          description: parsedInput.description || undefined,
          certificateTemplateId: templateId,
        },
      });
      if (count !== 1) throw new ActionError("Program not found.");
    } else {
      const dup = await db.program.findUnique({
        where: {
          organizationId_slug: { organizationId: ctx.tenant.id, slug: parsedInput.slug },
        },
      });
      if (dup) throw new ActionError("A program with that slug already exists.");
      const program = await db.program.create({
        data: {
          organizationId: ctx.tenant.id,
          createdById: ctx.session.user.id,
          title: parsedInput.title,
          slug: parsedInput.slug,
          description: parsedInput.description || undefined,
          certificateTemplateId: templateId,
        },
      });
      programId = program.id;
    }
    revalidatePath(`/org/${ctx.tenant.slug}/programs`);
    return { programId };
  });

export const setProgramStatus = orgAdminClient
  .inputSchema(
    z.object({
      tenantSlug: slugSchema,
      programId: z.uuid(),
      status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { programId, status } = parsedInput;
    const { count } = await db.program.updateMany({
      where: {
        id: programId,
        organizationId: ctx.tenant.id,
        ...(status === "ACTIVE" ? { items: { some: {} } } : {}),
      },
      data: { status },
    });
    if (count !== 1) {
      await assertProgramInTenant(programId, ctx.tenant.id);
      throw new ActionError("Add at least one item before activating.");
    }
    revalidatePath(`/org/${ctx.tenant.slug}/programs/${programId}`);
    return { ok: true };
  });

export const addProgramItem = orgAdminClient
  .inputSchema(programItemSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertProgramInTenant(parsedInput.programId, ctx.tenant.id);

    // PUBLISHED alone is not enough: a PRIVATE or storefront-only title is
    // published too. An org may sequence its own titles or marketplace ones —
    // the same set the program builder page offers.
    const attachable = {
      status: "PUBLISHED" as const,
      OR: [{ organizationId: ctx.tenant.id }, LISTED_WHERE],
    };
    // A programme is only ever used through a contract or a free trial.
    const requireOurs = (item: Parameters<typeof canBeInContract>[0] & { title: string }) => {
      if (!canBeInContract(item, ctx.tenant.id)) {
        throw new ActionError(outsideItemMessage([item.title]));
      }
    };
    if (parsedInput.itemType === "COURSE") {
      const course = parsedInput.courseId
        ? await db.course.findFirst({
            where: { id: parsedInput.courseId, ...attachable },
            select: contractItemSelect,
          })
        : null;
      if (!course) throw new ActionError("Pick a published course.");
      requireOurs(course);
    } else {
      const project = parsedInput.projectId
        ? await db.project.findFirst({
            where: { id: parsedInput.projectId, ...attachable },
            select: { ...contractItemSelect, tier: true, defenseRequired: true },
          })
        : null;
      if (!project) throw new ActionError("Pick a published project.");
      requireOurs(project);
      if (isProjectComingSoon(project)) throw new ActionError(PROJECT_COMING_SOON_MESSAGE);
    }

    await editProgramItems(ctx, parsedInput.programId, async (tx) => {
      const last = await tx.programItem.findFirst({
        where: { programId: parsedInput.programId, organizationId: ctx.tenant.id },
        orderBy: { position: "desc" },
      });
      const item = await tx.programItem.create({
        data: {
          organizationId: ctx.tenant.id,
          programId: parsedInput.programId,
          position: (last?.position ?? -1) + 1,
          itemType: parsedInput.itemType,
          courseId: parsedInput.itemType === "COURSE" ? parsedInput.courseId : null,
          projectId: parsedInput.itemType === "PROJECT" ? parsedInput.projectId : null,
          required: parsedInput.required,
        },
      });
      return {
        field: "item",
        after: `${item.itemType}:${item.courseId ?? item.projectId}`,
      };
    });
    revalidatePath(`/org/${ctx.tenant.slug}/programs/${parsedInput.programId}`);
    return { ok: true };
  });

export const removeProgramItem = orgAdminClient
  .inputSchema(
    z.object({
      tenantSlug: slugSchema,
      programId: z.uuid(),
      itemId: z.uuid(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    await assertProgramInTenant(parsedInput.programId, ctx.tenant.id);
    const inProgram = { programId: parsedInput.programId, organizationId: ctx.tenant.id };
    await editProgramItems(ctx, parsedInput.programId, async (tx) => {
      const item = await tx.programItem.findFirst({
        where: { id: parsedInput.itemId, ...inProgram },
        select: { itemType: true, courseId: true, projectId: true },
      });
      // Clear unlock rules pointing at the removed item (never brick).
      await tx.programItem.updateMany({
        where: { ...inProgram, unlockAfterItemId: parsedInput.itemId },
        data: { unlockAfterItemId: null },
      });
      const { count } = await tx.programItem.deleteMany({
        where: { id: parsedInput.itemId, ...inProgram },
      });
      if (!item || count !== 1) throw new ActionError("Program item not found.");
      return { field: "item", before: `${item.itemType}:${item.courseId ?? item.projectId}` };
    });
    revalidatePath(`/org/${ctx.tenant.slug}/programs/${parsedInput.programId}`);
    return { ok: true };
  });

export const setUnlockRule = orgAdminClient
  .inputSchema(setUnlockRuleSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertProgramInTenant(parsedInput.programId, ctx.tenant.id);
    const items = await db.programItem.findMany({
      where: { programId: parsedInput.programId },
      select: { id: true, unlockAfterItemId: true, position: true },
    });
    const error = validateUnlockEdge(items, parsedInput.itemId, parsedInput.unlockAfterItemId);
    if (error) throw new ActionError(error);
    // `validateUnlockEdge` returns early when the rule is being cleared, so it
    // never proves `itemId` is one of this program's items — the write must.
    await editProgramItems(ctx, parsedInput.programId, async (tx) => {
      const updated = await tx.programItem.updateMany({
        where: {
          id: parsedInput.itemId,
          programId: parsedInput.programId,
          organizationId: ctx.tenant.id,
        },
        data: { unlockAfterItemId: parsedInput.unlockAfterItemId },
      });
      if (updated.count !== 1) throw new ActionError("Program item not found.");
      return {
        field: `unlockAfter:${parsedInput.itemId}`,
        after: parsedInput.unlockAfterItemId,
      };
    });
    revalidatePath(`/org/${ctx.tenant.slug}/programs/${parsedInput.programId}`);
    return { ok: true };
  });

/**
 * Bulk-enrolls activated seats into a program group (idempotent fan-out). `comingSoon` names the
 * program's items that are not available yet, and `runsUsedUp` those the licence has no mentored
 * run left for: the learners did not get either.
 */
export const bulkEnrollSeats = orgAdminClient
  .inputSchema(bulkEnrollSchema)
  .action(async ({ parsedInput, ctx }) => {
    const group = await db.programGroup.findFirst({
      where: { id: parsedInput.programGroupId, organizationId: ctx.tenant.id },
    });
    if (!group) {
      throw new ActionError("Cohort not found.");
    }

    // A seat enrols only into the programme its licence was bought for — the
    // same set the group panel offers. A tenant's catalogue or credit-pool
    // seats, or a seat on a lapsed licence, would otherwise grant a programme
    // nobody paid for.
    const seats = await db.licenseSeat.findMany({
      where: {
        id: { in: parsedInput.seatIds },
        status: "ACTIVATED",
        license: {
          organizationId: ctx.tenant.id,
          kind: "PROGRAM",
          programId: group.programId,
          status: "ACTIVE",
        },
      },
    });
    if (seats.length === 0) throw new ActionError("No activated seats selected.");

    const { enrolled, comingSoon, runsUsedUp } = await enrollSeatsInProgramGroup({
      programGroupId: group.id,
      seats: seats.flatMap((s) => (s.userId ? [{ id: s.id, userId: s.userId }] : [])),
    }).catch((err) => {
      if (err instanceof ProgramGroupFullError || err instanceof SeatEnrolledElsewhereError) {
        throw new ActionError(err.message);
      }
      throw err;
    });

    await db.auditLog.create({
      data: {
        actorId: ctx.session.user.id,
        actorKind: "USER",
        organizationId: ctx.tenant.id,
        action: "program.cohort.bulk_enrolled",
        entityType: "ProgramGroup",
        entityId: group.id,
        changes: {
          create: [
            { field: "enrolled", after: String(enrolled) },
            // Ids: the log is permanent, and a title is free text.
            ...comingSoon.map(({ id }) => ({ field: "itemNotAvailableYet", after: id })),
            ...runsUsedUp.map(({ id }) => ({ field: "projectRunsUsedUp", after: id })),
          ],
        },
      },
    });

    revalidatePath(`/org/${ctx.tenant.slug}/programs/${group.programId}`);
    return {
      enrolled,
      comingSoon: comingSoon.map((p) => p.title),
      runsUsedUp: runsUsedUp.map((p) => p.title),
    };
  });

/** Moves one seated learner to another group of the same program, with their projects and progress. */
export const moveSeatToGroup = orgAdminClient
  .inputSchema(moveSeatSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { seatId, programGroupId } = parsedInput;
    await moveSeatToProgramGroup({
      organizationId: ctx.tenant.id,
      seatId,
      programGroupId,
      audit: (tx, { programEnrollmentId, fromGroupId }) =>
        writeAudit(tx, {
          actorId: ctx.session.user.id,
          actorKind: "USER",
          organizationId: ctx.tenant.id,
          action: "program.cohort.learner_moved",
          entityType: "ProgramEnrollment",
          entityId: programEnrollmentId,
          changes: [{ field: "programGroupId", before: fromGroupId, after: programGroupId }],
        }),
    }).catch((err) => {
      if (err instanceof ProgramGroupFullError || err instanceof GroupMoveError) {
        throw new ActionError(err.message);
      }
      throw err;
    });
    revalidatePath(`/org/${ctx.tenant.slug}/programs`, "layout");
    return { ok: true };
  });

export const upsertProgramGroup = orgAdminClient
  .inputSchema(upsertProgramGroupSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertProgramInTenant(parsedInput.programId, ctx.tenant.id);
    const data = {
      name: parsedInput.name,
      startsAt: parsedInput.startsAt ?? null,
      endsAt: parsedInput.endsAt ?? null,
      capacity: parsedInput.capacity ?? null,
    };
    if (parsedInput.groupId) {
      // Scoped to the asserted program — a bare id would update across programs.
      const updated = await db.programGroup.updateMany({
        where: {
          id: parsedInput.groupId,
          programId: parsedInput.programId,
          organizationId: ctx.tenant.id,
        },
        data,
      });
      if (updated.count === 0) throw new ActionError("Cohort not found.");
    } else {
      await db.programGroup.create({
        data: {
          ...data,
          organizationId: ctx.tenant.id,
          programId: parsedInput.programId,
          status: "OPEN",
        },
      });
    }
    revalidatePath(`/org/${ctx.tenant.slug}/programs/${parsedInput.programId}`);
    return { ok: true };
  });
