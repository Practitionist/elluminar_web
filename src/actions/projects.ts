"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { amountInputToMinor } from "@/lib/commerce/amounts";
import { saveListPrice } from "@/lib/commerce/list-price";
import { getGstRateBps } from "@/lib/commerce/pricing";
import { PRICE_FLOOR_SELLER_MESSAGE, projectNetBlocker } from "@/lib/commerce/project-price-floor";
import { db } from "@/lib/db";
import { taxFromInclusive } from "@/lib/money";
import { ActionError, adminActionClient, studioActionClient } from "@/lib/safe-action";
import { slugSchema } from "@/lib/validation/tenant";

const editorClient = studioActionClient(["OWNER", "ADMIN", "INSTRUCTOR"]);

async function assertProjectInTenant(projectId: string, organizationId: string) {
  const project = await db.project.findFirst({ where: { id: projectId, organizationId } });
  if (!project) throw new ActionError("Project not found.");
  return project;
}

export const createProject = editorClient
  .inputSchema(
    z.object({
      tenantSlug: slugSchema,
      title: z.string().min(3).max(140),
      slug: slugSchema,
      tier: z.enum(["SPRINT", "CAPSTONE", "FLAGSHIP"]).default("CAPSTONE"),
      summary: z.string().min(20).max(500),
      brief: z.string().min(50).max(20000),
      techStack: z.array(z.string().min(1).max(30)).max(12).default([]),
      durationWeeksMin: z.number().int().min(1).max(52),
      durationWeeksMax: z.number().int().min(1).max(52),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    if (parsedInput.durationWeeksMax < parsedInput.durationWeeksMin) {
      throw new ActionError("Max duration must be ≥ min duration.");
    }
    const dup = await db.project.findUnique({
      where: { organizationId_slug: { organizationId: ctx.tenant.id, slug: parsedInput.slug } },
    });
    if (dup) throw new ActionError("A project with that slug already exists.");

    const rubric = await db.rubric.create({
      data: {
        organizationId: ctx.tenant.id,
        name: `${parsedInput.title} rubric`,
        criteria: {
          create: [
            { name: "Correctness", description: "Does what the brief asks, including the edge cases", weightBps: 4000, position: 0 },
            { name: "Code quality", description: "Structure, tests, readability", weightBps: 3000, position: 1 },
            { name: "Design judgment", description: "Tradeoffs made and justified", weightBps: 3000, position: 2 },
          ],
        },
      },
    });

    const project = await db.project.create({
      data: {
        organizationId: ctx.tenant.id,
        createdById: ctx.session.user.id,
        title: parsedInput.title,
        slug: parsedInput.slug,
        tier: parsedInput.tier,
        summary: parsedInput.summary,
        brief: parsedInput.brief,
        techStack: parsedInput.techStack,
        durationWeeksMin: parsedInput.durationWeeksMin,
        durationWeeksMax: parsedInput.durationWeeksMax,
        mentorMinutesBudget: parsedInput.tier === "FLAGSHIP" ? 900 : parsedInput.tier === "CAPSTONE" ? 240 : 60,
        defenseRequired: parsedInput.tier !== "SPRINT",
        rubricId: rubric.id,
        milestones: {
          create: [
            { title: "Design & plan", description: "Architecture doc + scoped plan", position: 0, expectedWeek: 1, deliverables: { create: [{ position: 0, label: "design doc" }] }, isReviewCheckpoint: true, weightBps: 2000 },
            { title: "Working core", description: "Core functionality demonstrably working", position: 1, expectedWeek: 3, deliverables: { create: [{ position: 0, label: "repo" }, { position: 1, label: "demo" }] }, isReviewCheckpoint: true, weightBps: 4000 },
            { title: "Hardening & final", description: "Edge cases, tests, final delivery", position: 2, expectedWeek: 5, deliverables: { create: [{ position: 0, label: "final repo" }, { position: 1, label: "writeup" }] }, isReviewCheckpoint: true, weightBps: 4000 },
          ],
        },
      },
    });

    revalidatePath(`/studio/${ctx.tenant.slug}/projects`);
    return { projectId: project.id };
  });

export const updateProjectBasics = editorClient
  .inputSchema(
    z.object({
      tenantSlug: slugSchema,
      projectId: z.uuid(),
      title: z.string().min(3).max(140),
      summary: z.string().min(20).max(500),
      brief: z.string().min(50).max(20000),
      techStack: z.array(z.string().min(1).max(30)).max(12),
      visibility: z.enum(["MARKETPLACE", "TENANT_ONLY", "PRIVATE"]),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    await assertProjectInTenant(parsedInput.projectId, ctx.tenant.id);
    await db.project.update({
      where: { id: parsedInput.projectId, organizationId: ctx.tenant.id },
      data: {
        title: parsedInput.title,
        summary: parsedInput.summary,
        brief: parsedInput.brief,
        techStack: parsedInput.techStack,
        visibility: parsedInput.visibility,
      },
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/projects/${parsedInput.projectId}`);
    return { ok: true };
  });

export const setProjectPrice = editorClient
  .inputSchema(
    z.object({
      tenantSlug: slugSchema,
      projectId: z.uuid(),
      amountRupees: z.number().min(0).max(2_000_000),
      mentorLevel: z.enum(["ASSOCIATE", "SENIOR", "PRINCIPAL"]).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const project = await assertProjectInTenant(parsedInput.projectId, ctx.tenant.id);
    const mentorLevel = parsedInput.mentorLevel ?? null;
    const amountMinor = amountInputToMinor(parsedInput.amountRupees);
    // Checkout asks again: discounts, GST and mentor fees can all change after the price is set.
    const { taxableMinor } = taxFromInclusive(amountMinor, await getGstRateBps());
    const blocked = await projectNetBlocker(db, project, taxableMinor);
    if (blocked) throw new ActionError(PRICE_FLOOR_SELLER_MESSAGE[blocked]);
    await saveListPrice(
      { projectId: parsedInput.projectId, mentorLevel },
      { itemType: "PROJECT", projectId: parsedInput.projectId, mentorLevel },
      { amountMinor },
    );
    revalidatePath(`/studio/${ctx.tenant.slug}/projects/${parsedInput.projectId}`);
    return { ok: true };
  });

export const submitProjectForReview = editorClient
  .inputSchema(z.object({ tenantSlug: slugSchema, projectId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    const project = await assertProjectInTenant(parsedInput.projectId, ctx.tenant.id);
    if (ctx.tenant.status !== "APPROVED") {
      throw new ActionError("Your school must be approved before publishing.");
    }
    const [milestones, price] = await Promise.all([
      db.milestone.count({ where: { projectId: project.id } }),
      db.price.findFirst({ where: { projectId: project.id, active: true } }),
    ]);
    if (milestones === 0) throw new ActionError("Add at least one milestone.");
    if (!price) throw new ActionError("Set a price first.");
    // Compare-and-swap, as in `submitCourseForReview`: a stale submit must not
    // pull a PUBLISHED project out of the catalogue and back into moderation.
    const { count } = await db.project.updateMany({
      where: {
        id: project.id,
        organizationId: ctx.tenant.id,
        status: { in: ["DRAFT", "UNLISTED", "ARCHIVED"] },
      },
      data: { status: "IN_REVIEW" },
    });
    if (count !== 1) throw new ActionError("This project is already live or awaiting review.");
    revalidatePath(`/studio/${ctx.tenant.slug}/projects/${project.id}`);
    return { ok: true };
  });

export const reviewProject = adminActionClient
  .inputSchema(
    z.object({
      projectId: z.uuid(),
      decision: z.enum(["PUBLISHED", "DRAFT"]),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const project = await db.project.findUnique({ where: { id: parsedInput.projectId } });
    if (!project) throw new ActionError("Project not found.");
    await db.$transaction(async (tx) => {
      const { count } = await tx.project.updateMany({
        where: { id: project.id, status: project.status },
        data: {
          status: parsedInput.decision,
          publishedAt: parsedInput.decision === "PUBLISHED" ? new Date() : project.publishedAt,
        },
      });
      if (count !== 1) throw new ActionError("The project changed meanwhile. Reload and retry.");
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: project.organizationId,
        action: `project.review.${parsedInput.decision.toLowerCase()}`,
        entityType: "Project",
        entityId: project.id,
        changes: [{ field: "status", before: project.status, after: parsedInput.decision }],
      });
    });
    revalidatePath("/admin/moderation");
    return { ok: true };
  });
