"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { isPublicItem } from "@/lib/catalog-visibility";
import { amountInputToMinor } from "@/lib/commerce/amounts";
import { saveListPrice } from "@/lib/commerce/list-price";
import { getGstRateBps } from "@/lib/commerce/pricing";
import { PRICE_FLOOR_SELLER_MESSAGE, projectNetBlocker } from "@/lib/commerce/project-price-floor";
import { nameableWhere, NAMING_ROLES, notifyNamed } from "@/lib/content-names";
import { db } from "@/lib/db";
import { licencesFacingMoreReviews } from "@/lib/enterprise/project-licences";
import { projectGaps } from "@/lib/learning/project-content";
import { taxFromInclusive } from "@/lib/money";
import { ActionError, adminActionClient, studioActionClient } from "@/lib/safe-action";
import { saveMarkingGuideSchema, saveProjectStepsSchema } from "@/lib/validation/project";
import { personIdSchema, slugSchema } from "@/lib/validation/tenant";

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
        // One step for the first of the two reviews included by default; the last is the final marking.
        steps: {
          create: [
            { title: "Design & plan", description: "Architecture doc + scoped plan", position: 0, expectedWeek: 1, deliverables: ["design doc"] },
            { title: "Working core", description: "Core functionality demonstrably working", position: 1, expectedWeek: 3, deliverables: ["repo", "demo"], isReviewCheckpoint: true },
            { title: "Hardening & final", description: "Edge cases, tests, final delivery", position: 2, expectedWeek: 5, deliverables: ["final repo", "writeup"] },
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
      visibility: z.enum(["MARKETPLACE", "STUDIO_PAGE_ONLY", "PRIVATE"]),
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

/**
 * Sets the name on the project's page. Like the title and summary, it takes effect at once, without
 * another staff review.
 */
export const setProjectAuthor = studioActionClient(NAMING_ROLES)
  .inputSchema(
    z.object({ tenantSlug: slugSchema, projectId: z.uuid(), userId: personIdSchema.nullable() }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectId, userId } = parsedInput;
    const organizationId = ctx.tenant.id;
    const project = await assertProjectInTenant(projectId, organizationId);
    // Also keeps an author who has left since.
    if (project.authorId === userId) return { ok: true };
    await db.$transaction(async (tx) => {
      if (userId) {
        const allowed = await tx.membership.count({
          where: { ...nameableWhere(organizationId), userId },
        });
        if (allowed !== 1) {
          throw new ActionError("Only people on your team who can teach can be named. Reload the page.");
        }
      }
      const { count } = await tx.project.updateMany({
        where: { id: projectId, organizationId, authorId: project.authorId },
        data: { authorId: userId },
      });
      if (count !== 1) throw new ActionError(EDITED_MEANWHILE);
      // The update holds the row, so this is what the project is when the notice goes out.
      const now = await tx.project.findFirstOrThrow({
        where: { id: projectId, organizationId },
        select: { title: true, status: true, visibility: true },
      });
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: ctx.membership ? "USER" : "ADMIN",
        organizationId,
        action: "project.author_changed",
        entityType: "Project",
        entityId: projectId,
        changes: [{ field: "authorId", before: project.authorId, after: userId }],
      });
      await notifyNamed(tx, {
        userIds: userId ? [userId] : [],
        actorId: ctx.session.user.id,
        as: "author",
        studio: ctx.tenant.displayName,
        title: now.title,
        published:
          now.status === "PUBLISHED" &&
          isPublicItem({ visibility: now.visibility, organization: ctx.tenant }),
      });
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/projects/${projectId}`);
    return { ok: true };
  });

/** Saving a long project writes many rows, and the database is a network hop away. */
const EDIT_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

const EDITED_MEANWHILE = "This project was changed in another window. Reload the page and try again.";

/**
 * What staff approved is no longer what the project holds, so it goes back to DRAFT: off sale, until it
 * is sent for approval and approved again. Runs already started keep their own copy.
 */
async function backToDraft(
  tx: Prisma.TransactionClient,
  project: { id: string; organizationId: string },
  actorId: string,
) {
  const [before] = await tx.$queryRaw<Array<{ status: string }>>`
    SELECT "status"::text AS "status" FROM "projects" WHERE "id" = ${project.id}::uuid FOR UPDATE`;
  if (!before || before.status === "DRAFT") return;
  await tx.project.updateMany({
    where: { id: project.id, organizationId: project.organizationId },
    data: { status: "DRAFT" },
  });
  await writeAudit(tx, {
    actorId,
    actorKind: "USER",
    organizationId: project.organizationId,
    action: "project.edited.back_to_draft",
    entityType: "Project",
    entityId: project.id,
    changes: [{ field: "status", before: before.status, after: "DRAFT" }],
  });
}

/**
 * Saves the whole list of steps and the number of included reviews. The steps become a new set under the
 * next version; the old ones stay for the runs that started with them.
 */
export const saveProjectSteps = editorClient
  .inputSchema(saveProjectStepsSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { projectId, stepsVersion, includedReviews, steps } = parsedInput;
    const organizationId = ctx.tenant.id;
    await assertProjectInTenant(projectId, organizationId);
    await db.$transaction(async (tx) => {
      const version = stepsVersion + 1;
      const { count } = await tx.project.updateMany({
        where: { id: projectId, organizationId, stepsVersion },
        data: { stepsVersion: version, includedReviews },
      });
      if (count !== 1) throw new ActionError(EDITED_MEANWHILE);
      for (const [position, step] of steps.entries()) {
        await tx.projectStep.create({
          data: {
            organizationId,
            projectId,
            version,
            position,
            title: step.title,
            description: step.description,
            expectedWeek: step.expectedWeek,
            isReviewCheckpoint: step.isReviewCheckpoint,
            deliverables: step.deliverables,
          },
        });
      }
      await backToDraft(tx, { id: projectId, organizationId }, ctx.session.user.id);
    }, EDIT_TX_OPTIONS);
    revalidatePath(`/studio/${ctx.tenant.slug}/projects/${projectId}`);
    return { ok: true };
  });

/** Saves the marking guide as a new one of this organization; reviews keep pointing at the old criteria. */
export const saveMarkingGuide = editorClient
  .inputSchema(saveMarkingGuideSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { projectId, rubricId, criteria } = parsedInput;
    const organizationId = ctx.tenant.id;
    const project = await db.project.findFirst({
      where: { id: projectId, organizationId, rubricId },
      select: { rubric: { select: { name: true, version: true } } },
    });
    if (!project) throw new ActionError(EDITED_MEANWHILE);
    await db.$transaction(async (tx) => {
      const rubric = await tx.rubric.create({
        data: {
          organizationId,
          name: project.rubric.name,
          version: project.rubric.version + 1,
          criteria: {
            create: criteria.map((c, position) => ({
              name: c.name,
              description: c.description || null,
              weightBps: c.weightBps,
              position,
              levels: {
                create: c.levels.map((l, i) => ({
                  position: i,
                  label: l.label,
                  description: l.description || null,
                  scoreBps: l.scoreBps,
                })),
              },
            })),
          },
        },
      });
      const { count } = await tx.project.updateMany({
        where: { id: projectId, organizationId, rubricId },
        data: { rubricId: rubric.id },
      });
      if (count !== 1) throw new ActionError(EDITED_MEANWHILE);
      await backToDraft(tx, { id: projectId, organizationId }, ctx.session.user.id);
    }, EDIT_TX_OPTIONS);
    revalidatePath(`/studio/${ctx.tenant.slug}/projects/${projectId}`);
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
      throw new ActionError("Your studio must be approved before publishing.");
    }
    const [steps, criteria, prices] = await Promise.all([
      db.projectStep.findMany({ where: { projectId: project.id, version: project.stepsVersion } }),
      db.rubricCriterion.findMany({ where: { rubricId: project.rubricId } }),
      db.price.findMany({ where: { projectId: project.id, active: true } }),
    ]);
    const gaps = projectGaps({ includedReviews: project.includedReviews, steps, criteria });
    if (gaps.length > 0) throw new ActionError(gaps.join(" "));
    if (prices.length === 0) throw new ActionError("Set a price first.");
    // A price set earlier may not cover the number of reviews chosen since.
    const gstRateBps = await getGstRateBps();
    for (const price of prices) {
      const { taxableMinor } = taxFromInclusive(price.amountMinor, gstRateBps);
      const blocked = await projectNetBlocker(db, project, taxableMinor);
      if (blocked) throw new ActionError(PRICE_FLOOR_SELLER_MESSAGE[blocked]);
    }
    // Compare-and-swap, as in `submitCourseForReview`: a stale submit must not
    // pull a PUBLISHED project out of the catalogue and back into moderation.
    const { count } = await db.project.updateMany({
      where: {
        id: project.id,
        organizationId: ctx.tenant.id,
        status: { in: ["DRAFT", "ARCHIVED"] },
        // Exactly what was checked above.
        stepsVersion: project.stepsVersion,
        rubricId: project.rubricId,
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
      /** What staff were looking at. The decision is about exactly this, so any change since refuses it. */
      seen: z.object({
        stepsVersion: z.number().int(),
        rubricId: z.uuid(),
        includedReviews: z.number().int(),
        /** Covers the project's own fields, the title and the brief among them. */
        updatedAt: z.coerce.date(),
        /** The licences the page named as costing more (`licencesFacingMoreReviews`). */
        licenceIds: z.array(z.uuid()),
      }),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const project = await db.project.findUnique({ where: { id: parsedInput.projectId } });
    if (!project) throw new ActionError("Project not found.");
    if (parsedInput.decision === "PUBLISHED" && project.status !== "IN_REVIEW") {
      throw new ActionError("This project isn't waiting for approval. Reload the page.");
    }
    const { licenceIds, ...seen } = parsedInput.seen;
    await db.$transaction(async (tx) => {
      const { count } = await tx.project.updateMany({
        where: { id: project.id, status: project.status, ...seen },
        data: {
          status: parsedInput.decision,
          ...(parsedInput.decision === "PUBLISHED"
            ? { approvedReviews: seen.includedReviews }
            : {}),
          publishedAt: parsedInput.decision === "PUBLISHED" ? new Date() : project.publishedAt,
        },
      });
      if (count !== 1) {
        throw new ActionError(
          "The author changed this project after you opened the page. Reload it and read it again.",
        );
      }
      if (parsedInput.decision === "PUBLISHED") {
        const affected = await licencesFacingMoreReviews(project, tx);
        if (affected.some((l) => !licenceIds.includes(l.id))) {
          throw new ActionError(
            "Another licence now includes this project and would cost more. Reload the page to see it.",
          );
        }
      }
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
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
