"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/lib/db";
import { validateUnlockEdge } from "@/lib/enterprise/unlock";
import { ActionError, orgActionClient } from "@/lib/safe-action";
import {
  bulkEnrollSchema,
  programItemSchema,
  setUnlockRuleSchema,
  upsertProgramCohortSchema,
  upsertProgramSchema,
} from "@/lib/validation/enterprise";
import { slugSchema } from "@/lib/validation/tenant";

const orgAdminClient = orgActionClient(["OWNER", "ADMIN"]);

async function assertProgramInTenant(programId: string, organizationId: string) {
  const program = await db.program.findFirst({ where: { id: programId, organizationId } });
  if (!program) {
    throw new ActionError("Program not found.");
  }
  return program;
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
        where: { id: templateId, OR: [{ organizationId: ctx.tenant.id }, { organizationId: null }] },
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
      const template = existing
        ? await db.certificateTemplate.update({
            where: { id: existing.id, organizationId: ctx.tenant.id },
            data: { coBrandPartnerName: parsedInput.coBrandPartnerName },
          })
        : await db.certificateTemplate.create({
            data: {
              organizationId: ctx.tenant.id,
              kind: "PROGRAM",
              name: `${ctx.tenant.displayName} co-branded`,
              layout: "LANDSCAPE_A4",
              heading: "Program Certificate",
              coBrandPartnerName: parsedInput.coBrandPartnerName,
            },
          });
      templateId = template.id;
    }

    let programId = parsedInput.programId;
    if (programId) {
      await assertProgramInTenant(programId, ctx.tenant.id);
      await db.program.update({
        where: { id: programId },
        data: {
          title: parsedInput.title,
          slug: parsedInput.slug,
          description: parsedInput.description || undefined,
          certificateTemplateId: templateId,
        },
      });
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
    const program = await assertProgramInTenant(parsedInput.programId, ctx.tenant.id);
    if (parsedInput.status === "ACTIVE") {
      const items = await db.programItem.count({ where: { programId: program.id } });
      if (items === 0) throw new ActionError("Add at least one item before activating.");
    }
    await db.program.update({
      where: { id: program.id },
      data: { status: parsedInput.status },
    });
    revalidatePath(`/org/${ctx.tenant.slug}/programs/${program.id}`);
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
      OR: [{ organizationId: ctx.tenant.id }, { visibility: "MARKETPLACE" as const }],
    };
    if (parsedInput.itemType === "COURSE") {
      const course = parsedInput.courseId
        ? await db.course.findFirst({
            where: { id: parsedInput.courseId, ...attachable },
            select: { id: true },
          })
        : null;
      if (!course) throw new ActionError("Pick a published course.");
    } else {
      const project = parsedInput.projectId
        ? await db.project.findFirst({
            where: { id: parsedInput.projectId, ...attachable },
            select: { id: true },
          })
        : null;
      if (!project) throw new ActionError("Pick a published project.");
    }

    const last = await db.programItem.findFirst({
      where: { programId: parsedInput.programId },
      orderBy: { position: "desc" },
    });
    await db.programItem.create({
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
    await db.$transaction([
      // Clear unlock rules pointing at the removed item (never brick).
      db.programItem.updateMany({
        where: { programId: parsedInput.programId, unlockAfterItemId: parsedInput.itemId },
        data: { unlockAfterItemId: null },
      }),
      // Scoped to the asserted program — a bare id would delete across programs.
      db.programItem.deleteMany({
        where: { id: parsedInput.itemId, programId: parsedInput.programId },
      }),
    ]);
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
    const updated = await db.programItem.updateMany({
      where: { id: parsedInput.itemId, programId: parsedInput.programId },
      data: { unlockAfterItemId: parsedInput.unlockAfterItemId },
    });
    if (updated.count !== 1) throw new ActionError("Program item not found.");
    revalidatePath(`/org/${ctx.tenant.slug}/programs/${parsedInput.programId}`);
    return { ok: true };
  });

/** Bulk-enrolls activated seats into a program cohort (idempotent fan-out). */
export const bulkEnrollSeats = orgAdminClient
  .inputSchema(bulkEnrollSchema)
  .action(async ({ parsedInput, ctx }) => {
    const cohort = await db.programCohort.findFirst({
      where: { id: parsedInput.programCohortId, organizationId: ctx.tenant.id },
      include: { _count: { select: { enrollments: true } } },
    });
    if (!cohort) {
      throw new ActionError("Cohort not found.");
    }
    if (
      cohort.capacity != null &&
      cohort._count.enrollments + parsedInput.seatIds.length > cohort.capacity
    ) {
      throw new ActionError(
        `Capacity exceeded: ${cohort._count.enrollments} enrolled, ${cohort.capacity} capacity.`,
      );
    }

    // A seat enrols only into the programme its licence was bought for — the
    // same set the cohort panel offers. A tenant's catalogue or credit-pool
    // seats, or a seat on a lapsed licence, would otherwise grant a programme
    // nobody paid for.
    const seats = await db.licenseSeat.findMany({
      where: {
        id: { in: parsedInput.seatIds },
        status: "ACTIVATED",
        license: {
          organizationId: ctx.tenant.id,
          kind: "PROGRAM",
          programId: cohort.programId,
          status: "ACTIVE",
        },
      },
    });
    if (seats.length === 0) throw new ActionError("No activated seats selected.");

    const { enrollUserInProgramCohort } = await import("@/lib/enterprise/fanout");
    let enrolled = 0;
    for (const seat of seats) {
      if (!seat.userId) continue;
      await enrollUserInProgramCohort({
        programCohortId: cohort.id,
        userId: seat.userId,
        licenseSeatId: seat.id,
      });
      enrolled += 1;
    }

    await db.auditLog.create({
      data: {
        actorUserId: ctx.session.user.id,
        actorKind: "USER",
        organizationId: ctx.tenant.id,
        action: "program.cohort.bulk_enrolled",
        entityType: "ProgramCohort",
        entityId: cohort.id,
        changes: { create: [{ field: "enrolled", after: String(enrolled) }] },
      },
    });

    revalidatePath(`/org/${ctx.tenant.slug}/programs/${cohort.programId}`);
    return { enrolled };
  });

export const upsertProgramCohort = orgAdminClient
  .inputSchema(upsertProgramCohortSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertProgramInTenant(parsedInput.programId, ctx.tenant.id);
    const data = {
      name: parsedInput.name,
      startsAt: parsedInput.startsAt ?? null,
      endsAt: parsedInput.endsAt ?? null,
      capacity: parsedInput.capacity ?? null,
    };
    if (parsedInput.cohortId) {
      // Scoped to the asserted program — a bare id would update across programs.
      const updated = await db.programCohort.updateMany({
        where: {
          id: parsedInput.cohortId,
          programId: parsedInput.programId,
          organizationId: ctx.tenant.id,
        },
        data,
      });
      if (updated.count === 0) throw new ActionError("Cohort not found.");
    } else {
      await db.programCohort.create({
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
