import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { PublishStatus } from "@/generated/prisma/enums";

/**
 * The versions of a project (`ProjectVersion`): what a buyer gets. An approved one never changes, in the
 * database too. At most one is open, and it is always the newest: its author writes it, staff approve it,
 * and it then goes on sale in place of the one before.
 */

type Tx = Prisma.TransactionClient;

/** A marking guide with its criteria and levels, in the order written. */
export const GUIDE_CRITERIA = {
  criteria: {
    orderBy: { position: "asc" },
    include: { levels: { orderBy: { position: "asc" } } },
  },
} satisfies Prisma.RubricInclude;

/** Everything a version holds. */
export const VERSION_CONTENT = {
  steps: { orderBy: { position: "asc" } },
  rubric: { include: GUIDE_CRITERIA },
} satisfies Prisma.ProjectVersionInclude;

/** The newest version, open or approved. */
export const NEWEST_VERSION = {
  orderBy: { number: "desc" },
  take: 1,
} satisfies Prisma.Project$versionsArgs;

/** Everything that opens, changes or approves a version takes this lock first. */
export async function lockProject(tx: Tx, projectId: string) {
  await tx.$queryRaw`SELECT "id" FROM "projects" WHERE "id" = ${projectId}::uuid FOR UPDATE`;
}

/**
 * The open version for a change by its author: the newest one, or the next one with the same content when
 * the newest is approved. Null when the author was not looking at the newest as it is now.
 */
export async function versionToEdit(
  tx: Tx,
  project: { id: string; organizationId: string },
  seen: { versionId: string; updatedAt: Date },
) {
  await lockProject(tx, project.id);
  const newest = await tx.projectVersion.findFirst({
    where: { projectId: project.id, organizationId: project.organizationId },
    orderBy: { number: "desc" },
    include: { steps: { orderBy: { position: "asc" } } },
  });
  if (newest?.id !== seen.versionId || newest.updatedAt.getTime() !== seen.updatedAt.getTime()) {
    return null;
  }
  if (!newest.approvedAt) return newest;
  const { organizationId } = project;
  const next = await tx.projectVersion.create({
    data: {
      organizationId,
      projectId: project.id,
      number: newest.number + 1,
      brief: newest.brief,
      rubricId: newest.rubricId,
      includedReviews: newest.includedReviews,
    },
  });
  await tx.projectStep.createMany({
    data: newest.steps.map((s) => ({
      organizationId,
      projectVersionId: next.id,
      title: s.title,
      description: s.description,
      deliverables: s.deliverables,
      position: s.position,
      expectedWeek: s.expectedWeek,
      isReviewCheckpoint: s.isReviewCheckpoint,
    })),
  });
  return next;
}

/**
 * The version a price has to cover: the one on sale, or the newest while none is. One that waits for staff
 * goes on sale at the same prices, so the price has to cover that too: whichever includes more reviews.
 */
export function versionToPrice<V extends { includedReviews: number }>(project: {
  status: PublishStatus;
  publishedVersion: V | null;
  versions: Array<V & { submittedAt: Date | null }>;
}): V {
  const newest = project.versions[0]!;
  const onSale = project.status === "PUBLISHED" ? project.publishedVersion : null;
  if (!onSale) return newest;
  return newest.submittedAt && newest.includedReviews > onSale.includedReviews ? newest : onSale;
}
