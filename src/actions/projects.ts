"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { canSell } from "@/lib/auth/tenant-access";
import { isPublicItem } from "@/lib/catalog-visibility";
import { amountInputToMinor } from "@/lib/commerce/amounts";
import { saveListPrice } from "@/lib/commerce/list-price";
import { getGstRateBps } from "@/lib/commerce/pricing";
import { PRICE_FLOOR_SELLER_MESSAGE, projectNetBlocker } from "@/lib/commerce/project-price-floor";
import { lockNameable, notifyNamed } from "@/lib/content-names";
import { db } from "@/lib/db";
import { licencesFacingMoreReviews } from "@/lib/enterprise/project-licences";
import { projectGaps } from "@/lib/learning/project-content";
import {
  NEWEST_VERSION,
  VERSION_CONTENT,
  versionToEdit,
  versionToPrice,
} from "@/lib/learning/project-versions";
import { closeChanges, differs, noteChange, recordDecision, tellOnSale } from "@/lib/moderation";
import { formatMoney, taxFromInclusive } from "@/lib/money";
import { newProduct } from "@/lib/new-product";
import { lockProduct } from "@/lib/product";
import { ActionError, adminActionClient, tenantActionClient } from "@/lib/safe-action";
import {
  saveMarkingGuideSchema,
  saveProjectBriefSchema,
  saveProjectStepsSchema,
} from "@/lib/validation/project";
import { reviewDecisionSchema } from "@/lib/validation/moderation";
import { personIdSchema, slugSchema } from "@/lib/validation/tenant";

const editorClient = tenantActionClient("content.edit");

async function assertProjectInTenant(
  projectId: string,
  organizationId: string,
  client: Pick<Prisma.TransactionClient, "project"> = db,
) {
  const project = await client.project.findFirst({
    where: { id: projectId, organizationId },
    include: { product: { select: { title: true, summary: true } } },
  });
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
    const dup = await db.product.findFirst({
      where: { organizationId: ctx.tenant.id, type: "PROJECT", slug: parsedInput.slug },
      select: { id: true },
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

    const project = await db.product.create({
      data: newProduct({
        type: "PROJECT",
        organizationId: ctx.tenant.id,
        createdById: ctx.session.user.id,
        title: parsedInput.title,
        slug: parsedInput.slug,
        summary: parsedInput.summary,
        project: {
          create: {
            tier: parsedInput.tier,
            techStack: parsedInput.techStack,
            durationWeeksMin: parsedInput.durationWeeksMin,
            durationWeeksMax: parsedInput.durationWeeksMax,
            mentorMinutesBudget:
              parsedInput.tier === "FLAGSHIP" ? 900 : parsedInput.tier === "CAPSTONE" ? 240 : 60,
            defenseRequired: parsedInput.tier !== "SPRINT",
            versions: {
              create: {
                number: 1,
                brief: parsedInput.brief,
                rubricId: rubric.id,
                // One step for the first of the two reviews included by default; the last is the final marking.
                steps: {
                  create: [
                    {
                      title: "Design & plan",
                      description: "Architecture doc + scoped plan",
                      position: 0,
                      expectedWeek: 1,
                      deliverables: ["design doc"],
                    },
                    {
                      title: "Working core",
                      description: "Core functionality demonstrably working",
                      position: 1,
                      expectedWeek: 3,
                      deliverables: ["repo", "demo"],
                      isReviewCheckpoint: true,
                    },
                    {
                      title: "Hardening & final",
                      description: "Edge cases, tests, final delivery",
                      position: 2,
                      expectedWeek: 5,
                      deliverables: ["final repo", "writeup"],
                    },
                  ],
                },
              },
            },
          },
        },
      }),
    });

    revalidatePath(`/studio/${ctx.tenant.slug}/projects`);
    return { projectId: project.id };
  });

/** What describes the project in the catalogue. It takes effect at once; what a buyer gets is in the version. */
export const updateProjectBasics = editorClient
  .inputSchema(
    z.object({
      tenantSlug: slugSchema,
      projectId: z.uuid(),
      title: z.string().min(3).max(140),
      summary: z.string().min(20).max(500),
      techStack: z.array(z.string().min(1).max(30)).max(12),
      visibility: z.enum(["MARKETPLACE", "STUDIO_PAGE_ONLY", "PRIVATE"]),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectId, title, summary, techStack } = parsedInput;
    await db.$transaction(async (tx) => {
      // Read under the lock: another save may have finished just before this one.
      if (!(await lockProduct(tx, projectId, ctx.tenant.id))) throw new ActionError("Project not found.");
      const before = await assertProjectInTenant(projectId, ctx.tenant.id, tx);
      // Always the product too, whose `updatedAt` tells staff that something changed.
      await tx.product.update({
        where: { id: projectId, type: "PROJECT", organizationId: ctx.tenant.id },
        data: {
          title,
          summary,
          visibility: parsedInput.visibility,
          project: { update: { techStack } },
        },
      });
      await noteChange(tx, {
        organizationId: ctx.tenant.id,
        actorId: ctx.session.user.id,
        item: { projectId },
        kinds: [
          ...(differs(before.product.title, title) ? (["TITLE"] as const) : []),
          ...(differs(before.product.summary, summary) || differs(before.techStack, techStack)
            ? (["PAGE_TEXT"] as const)
            : []),
        ],
      });
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/projects/${parsedInput.projectId}`);
    return { ok: true };
  });

/**
 * Sets the name on the project's page. Like the title and summary, it takes effect at once, without
 * another staff review.
 */
export const setProjectAuthor = tenantActionClient("names.choose")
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
      if (!(await lockProduct(tx, projectId, organizationId))) throw new ActionError("Project not found.");
      if (!(await lockNameable(tx, organizationId, userId ? [userId] : []))) {
        throw new ActionError("Only people on your team who can teach can be named. Reload the page.");
      }
      const { count } = await tx.project.updateMany({
        where: { id: projectId, organizationId, authorId: project.authorId },
        data: { authorId: userId },
      });
      if (count !== 1) throw new ActionError(EDITED_MEANWHILE);
      // Staff decide on the page they read, which names the author: this tells them that it changed.
      const now = await tx.product.update({
        where: { id: projectId, organizationId },
        data: { updatedAt: new Date() },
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
      await noteChange(tx, {
        organizationId,
        actorId: ctx.session.user.id,
        item: { projectId },
        kinds: ["NAMES"],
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
 * One change by the author to the newest version, or to the next one when that is approved: the approved
 * one stays on sale, and students who started keep theirs. A version that waits for staff comes back to
 * its author, who sends it again.
 */
async function editVersion(
  ctx: { tenant: { id: string; slug: string }; session: { user: { id: string } } },
  input: { projectId: string; seen: { versionId: string; updatedAt: Date } },
  change: (
    tx: Prisma.TransactionClient,
    version: { id: string; rubricId: string },
  ) => Promise<Prisma.ProjectVersionUncheckedUpdateManyInput>,
) {
  const organizationId = ctx.tenant.id;
  const { id } = await assertProjectInTenant(input.projectId, organizationId);
  await db.$transaction(async (tx) => {
    const version = await versionToEdit(tx, { id, organizationId }, input.seen);
    if (!version) throw new ActionError(EDITED_MEANWHILE);
    const data = await change(tx, version);
    const { count } = await tx.projectVersion.updateMany({
      where: { id: version.id, organizationId, approvedAt: null, submittedAt: version.submittedAt },
      data: { ...data, submittedAt: null },
    });
    if (count !== 1) throw new ActionError(EDITED_MEANWHILE);
    if (version.submittedAt) {
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "USER",
        organizationId,
        action: "project.edited.back_to_draft",
        entityType: "Project",
        entityId: id,
        changes: [
          { field: "submittedAt", before: version.submittedAt.toISOString(), after: null },
        ],
      });
    }
  }, EDIT_TX_OPTIONS);
  revalidatePath(`/studio/${ctx.tenant.slug}/projects/${id}`);
  return { ok: true };
}

export const saveProjectBrief = editorClient
  .inputSchema(saveProjectBriefSchema)
  .action(({ parsedInput, ctx }) =>
    editVersion(ctx, parsedInput, async () => ({ brief: parsedInput.brief })),
  );

/** Saves the whole list of steps and the number of included reviews. */
export const saveProjectSteps = editorClient
  .inputSchema(saveProjectStepsSchema)
  .action(({ parsedInput, ctx }) =>
    editVersion(ctx, parsedInput, async (tx, version) => {
      const organizationId = ctx.tenant.id;
      const projectVersionId = version.id;
      await tx.projectStep.deleteMany({ where: { projectVersionId, organizationId } });
      await tx.projectStep.createMany({
        data: parsedInput.steps.map((step, position) => ({
          organizationId,
          projectVersionId,
          position,
          title: step.title,
          description: step.description,
          expectedWeek: step.expectedWeek,
          isReviewCheckpoint: step.isReviewCheckpoint,
          deliverables: step.deliverables,
        })),
      });
      return { includedReviews: parsedInput.includedReviews };
    }),
  );

/** Saves the marking guide as a new one of this organization, because approved versions can share the old one. */
export const saveMarkingGuide = editorClient
  .inputSchema(saveMarkingGuideSchema)
  .action(({ parsedInput, ctx }) =>
    editVersion(ctx, parsedInput, async (tx, version) => {
      const before = await tx.rubric.findUniqueOrThrow({
        where: { id: version.rubricId },
        select: { name: true, version: true },
      });
      const rubric = await tx.rubric.create({
        data: {
          organizationId: ctx.tenant.id,
          name: before.name,
          version: before.version + 1,
          criteria: {
            create: parsedInput.criteria.map((c, position) => ({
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
      return { rubricId: rubric.id };
    }),
  );

export const setProjectPrice = tenantActionClient("prices.set")
  .inputSchema(
    z.object({
      tenantSlug: slugSchema,
      projectId: z.uuid(),
      amountRupees: z.number().min(0).max(2_000_000),
      mentorLevel: z.enum(["ASSOCIATE", "SENIOR", "PRINCIPAL"]).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectId } = parsedInput;
    const organizationId = ctx.tenant.id;
    await assertProjectInTenant(projectId, organizationId);
    const mentorLevel = parsedInput.mentorLevel ?? null;
    const amountMinor = amountInputToMinor(parsedInput.amountRupees);
    // Checkout asks again: discounts, GST and mentor fees can all change after the price is set.
    const { taxableMinor } = taxFromInclusive(amountMinor, await getGstRateBps());
    await db.$transaction(async (tx) => {
      // Sending and approving a version read the prices under the same lock.
      if (!(await lockProduct(tx, projectId, organizationId))) throw new ActionError("Project not found.");
      const project = await tx.project.findFirstOrThrow({
        where: { id: projectId, organizationId },
        include: {
          product: { select: { status: true, publishedVersion: true } },
          versions: NEWEST_VERSION,
        },
      });
      const toCover = versionToPrice({ ...project.product, versions: project.versions });
      const blocked = await projectNetBlocker(tx, project, toCover, taxableMinor);
      if (blocked) throw new ActionError(PRICE_FLOOR_SELLER_MESSAGE[blocked]);
      await saveListPrice(
        { productId: projectId, productType: "PROJECT", mentorLevel },
        { amountMinor },
        tx,
      );
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/projects/${projectId}`);
    return { ok: true };
  });

/** The first active price that cannot pay for this version's reviews. The caller holds the project's lock. */
async function priceTooLowFor(
  tx: Prisma.TransactionClient,
  project: { id: string } & Parameters<typeof projectNetBlocker>[1],
  version: { includedReviews: number },
  gstRateBps: number,
) {
  const prices = await tx.price.findMany({
    where: { productId: project.id, active: true },
    orderBy: [{ amountMinor: "asc" }, { id: "asc" }],
  });
  for (const price of prices) {
    const { taxableMinor } = taxFromInclusive(price.amountMinor, gstRateBps);
    const why = await projectNetBlocker(tx, project, version, taxableMinor);
    if (why) return { price, why };
  }
  return null;
}

/** Sends the newest version to staff. What is on sale stays on sale meanwhile. */
export const submitProjectForReview = editorClient
  .inputSchema(z.object({ tenantSlug: slugSchema, projectId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    const organizationId = ctx.tenant.id;
    const project = await db.project.findFirst({
      where: { id: parsedInput.projectId, organizationId },
      include: {
        versions: { ...NEWEST_VERSION, include: VERSION_CONTENT },
        product: {
          select: { status: true, prices: { where: { active: true }, select: { id: true } } },
        },
      },
    });
    const newest = project?.versions[0];
    if (!project || !newest) throw new ActionError("Project not found.");
    if (!canSell(ctx.tenant)) {
      throw new ActionError("Your studio must be approved before publishing.");
    }
    const nothingToSend = "This project is already live or awaiting review.";
    const onSale = project.product.status === "PUBLISHED";
    if (newest.approvedAt ? onSale : newest.submittedAt) throw new ActionError(nothingToSend);
    const gaps = projectGaps({
      includedReviews: newest.includedReviews,
      steps: newest.steps,
      criteria: newest.rubric.criteria,
    });
    if (gaps.length > 0) throw new ActionError(gaps.join(" "));
    if (project.product.prices.length === 0) throw new ActionError("Set a price first.");
    const gstRateBps = await getGstRateBps();
    await db.$transaction(async (tx) => {
      // Exactly what was checked above. An approved version that was taken off sale is sent as the next one.
      const seen = { versionId: newest.id, updatedAt: newest.updatedAt };
      const version = await versionToEdit(tx, project, seen);
      if (!version) throw new ActionError(EDITED_MEANWHILE);
      // A price set earlier may not cover the number of reviews chosen since.
      const tooLow = await priceTooLowFor(tx, project, newest, gstRateBps);
      if (tooLow) throw new ActionError(PRICE_FLOOR_SELLER_MESSAGE[tooLow.why]);
      const { count } = await tx.projectVersion.updateMany({
        where: { id: version.id, organizationId, approvedAt: null, submittedAt: null },
        data: { submittedAt: new Date() },
      });
      if (count !== 1) throw new ActionError(nothingToSend);
    }, EDIT_TX_OPTIONS);
    revalidatePath(`/studio/${ctx.tenant.slug}/projects/${project.id}`);
    return { ok: true };
  });

/**
 * Staff decide on the version they read. Approving it freezes it and puts it on sale at once. Sending it back
 * needs a reason and leaves what is on sale as it is (`takeOffline` in `src/actions/moderation.ts` ends a sale).
 */
export const reviewProject = adminActionClient
  .inputSchema(
    z.object({
      projectId: z.uuid(),
      /** What staff were looking at. The decision is about exactly this, so any change since refuses it. */
      seen: z.object({
        versionId: z.uuid(),
        versionUpdatedAt: z.coerce.date(),
        /** Of the product, which every change of the project's own fields moves too. */
        updatedAt: z.coerce.date(),
        /** The licences the page named as costing more (`licencesFacingMoreReviews`). */
        licenceIds: z.array(z.uuid()),
      }),
    }).and(reviewDecisionSchema),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectId, decision, seen } = parsedInput;
    const approve = decision === "PUBLISHED";
    const gstRateBps = await getGstRateBps();
    await db.$transaction(async (tx) => {
      await lockProduct(tx, projectId, null);
      const project = await tx.project.findUnique({
        where: { id: projectId },
        include: { product: { include: { publishedVersion: { select: { includedReviews: true } } } } },
      });
      const version = await tx.projectVersion.findFirst({
        where: { id: seen.versionId, projectId },
      });
      if (!project || !version) throw new ActionError("Project not found.");
      const { product } = project;
      if (version.submittedAt === null || version.approvedAt !== null) {
        throw new ActionError("This project isn't waiting for approval. Reload the page.");
      }
      const changed =
        "The author changed this project after you opened the page. Reload it and read it again.";
      if (
        version.updatedAt.getTime() !== seen.versionUpdatedAt.getTime() ||
        product.updatedAt.getTime() !== seen.updatedAt.getTime()
      ) {
        throw new ActionError(changed);
      }
      if (approve) {
        // Mentor fees and GST can have changed since the version was sent.
        const tooLow = await priceTooLowFor(tx, project, version, gstRateBps);
        if (tooLow) {
          const { mentorLevel, amountMinor } = tooLow.price;
          const name = mentorLevel ? `${mentorLevel.toLowerCase()} mentor price` : "base price";
          throw new ActionError(
            tooLow.why === "no-rates"
              ? `The ${name} can't be checked, because mentor fees for this kind of project are missing. Set them, then publish.`
              : `The ${name} of ${formatMoney(amountMinor)} does not cover the ${version.includedReviews} mentor reviews of this version. Send it back and ask the author to raise that price first.`,
          );
        }
      }
      const now = new Date();
      const { count } = await tx.projectVersion.updateMany({
        where: {
          id: version.id,
          projectId,
          updatedAt: seen.versionUpdatedAt,
          submittedAt: version.submittedAt,
          approvedAt: null,
        },
        data: approve ? { approvedAt: now } : { submittedAt: null },
      });
      if (count !== 1) throw new ActionError(changed);
      const item = { projectId };
      if (parsedInput.decision === "DRAFT") {
        const { reason } = parsedInput;
        await recordDecision(tx, { item, kind: "SENT_BACK", reason, staffId: ctx.session.user.id });
      } else {
        const { count } = await tx.product.updateMany({
          where: { id: projectId, type: "PROJECT", status: product.status, updatedAt: seen.updatedAt },
          data: { status: "PUBLISHED", publishedVersionId: version.id, publishedAt: now },
        });
        if (count !== 1) throw new ActionError(changed);
        await closeChanges(tx, item, ctx.session.user.id);
        await tellOnSale(tx, item, version.number);
        const affected = await licencesFacingMoreReviews(
          {
            id: projectId,
            includedReviews: version.includedReviews,
            approvedReviews: product.publishedVersion?.includedReviews ?? null,
          },
          tx,
        );
        if (affected.some((l) => !seen.licenceIds.includes(l.id))) {
          throw new ActionError(
            "Another licence now includes this project and would cost more. Reload the page to see it.",
          );
        }
      }
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: project.organizationId,
        action: `project.review.${decision.toLowerCase()}`,
        entityType: "Project",
        entityId: projectId,
        changes: [
          { field: "version", before: null, after: String(version.number) },
          {
            field: "status",
            before: product.status,
            after: approve ? "PUBLISHED" : product.status,
          },
        ],
      });
    });
    revalidatePath("/admin/moderation");
    return { ok: true };
  });
