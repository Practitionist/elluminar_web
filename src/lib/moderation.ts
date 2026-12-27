import "server-only";

import { revalidatePath, revalidateTag } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import type { ContentChangeKind, ContentDecisionKind } from "@/generated/prisma/enums";
import { rolesWith } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { HERO_SHOWCASE_TAG } from "@/lib/marketing/hero-picks";
import { notify } from "@/lib/notices";

/**
 * What staff decide about courses and projects, and what they get to see afterwards.
 *
 * - `ContentDecision`: the reason of a refusal or a take-down. The studio reads it.
 * - `ContentChange`: lessons, titles, names and pictures go online without an approval, so each published item that changed
 *   has one open row until staff mark it as seen or take the item offline.
 */

type Tx = Prisma.TransactionClient;
export type ModeratedItem = { courseId: string } | { projectId: string };

/** Lessons with their files, quizzes and options are several round trips. */
const EDIT_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

/** The lock of an organization's own names. Whoever changes one after reading it takes this first. */
export async function lockOrganization(tx: Tx, organizationId: string) {
  await tx.$queryRaw`SELECT 1 FROM "organizations" WHERE "id" = ${organizationId}::uuid FOR NO KEY UPDATE`;
}

/**
 * Locks the item by its product, as `lockProduct` does, and says whether its changes are for staff to see: it is
 * online, or it is a course that waits for approval. Edits, approvals and take-downs of one item therefore take turns.
 */
async function lockIfWatched(
  tx: Tx,
  organizationId: string,
  item: ModeratedItem | null,
): Promise<boolean> {
  const rows = !item
    ? await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM "organizations"
         WHERE "id" = ${organizationId}::uuid AND "status" = 'APPROVED' FOR NO KEY UPDATE`
    : await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM "products"
         WHERE "id" = ${"courseId" in item ? item.courseId : item.projectId}::uuid
           AND "organization_id" = ${organizationId}::uuid
           AND ("status" = 'PUBLISHED' OR ("type" = 'COURSE' AND "status" = 'IN_REVIEW')) FOR NO KEY UPDATE`;
  return rows.length > 0;
}

/** Puts a change on the staff list, in the transaction that makes it. Call it after the change. */
export async function noteChange(
  tx: Tx,
  input: {
    organizationId: string;
    actorId: string;
    /** Null for the organization's own names. */
    item: ModeratedItem | null;
    kinds: ContentChangeKind[];
  },
) {
  const { organizationId, actorId: lastChangedById, item, kinds } = input;
  if (kinds.length === 0 || !(await lockIfWatched(tx, organizationId, item))) return;
  const target = { courseId: null, projectId: null, ...item };
  const now = new Date();
  const open = await tx.contentChange.findFirst({ where: { organizationId, ...target, seenAt: null } });
  if (open) {
    const { count } = await tx.contentChange.updateMany({
      where: { id: open.id, seenAt: null },
      data: {
        kinds: [...new Set([...open.kinds, ...kinds])],
        // Clocks of two servers differ, and "seen" is about exactly one moment.
        lastChangedAt: new Date(Math.max(now.getTime(), open.lastChangedAt.getTime() + 1)),
        lastChangedById,
      },
    });
    if (count === 1) return;
  }
  await tx.contentChange.create({
    data: {
      organizationId,
      ...target,
      kinds: [...new Set(kinds)],
      firstChangedAt: now,
      lastChangedAt: now,
      lastChangedById,
    },
  });
}

/** One change to a course's lessons, together with its place on the staff list. */
export function editLessons<T>(
  ctx: { tenant: { id: string }; session: { user: { id: string } } },
  courseId: string,
  edit: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.$transaction(async (tx) => {
    const result = await edit(tx);
    await noteChange(tx, {
      organizationId: ctx.tenant.id,
      actorId: ctx.session.user.id,
      item: { courseId },
      kinds: ["LESSONS"],
    });
    return result;
  }, EDIT_TX_OPTIONS);
}

/** Whether a form changes what is stored. Undefined leaves the field alone, and blank is the same as nothing. */
export const differs = (before: unknown, after: unknown) =>
  after !== undefined && JSON.stringify(before ?? "") !== JSON.stringify(after ?? "");

/** Staff have looked at everything about this item. The caller holds the item's row. */
export async function closeChanges(tx: Tx, item: ModeratedItem, staffId: string) {
  await tx.contentChange.updateMany({
    where: { ...item, seenAt: null },
    data: { seenAt: new Date(), seenById: staffId },
  });
}

/** What staff decided, and what the studio does next. */
const DECISION_TEXT: Record<ContentDecisionKind, { title: string; next: string }> = {
  SENT_BACK: {
    title: "was sent back",
    next: "Change it and send it for approval again.",
  },
  TAKEN_DOWN: {
    title: "was taken off sale",
    next: "People who already have it keep it. To sell it again, change it and send it for approval.",
  },
};

/** Tells the studio about one of its items: its owner and admins, and whoever made the item while they are on the team. */
async function tellStudio(tx: Tx, item: ModeratedItem, words: (title: string) => { title: string; body: string }) {
  const { title, createdById, organization } = await tx.product.findUniqueOrThrow({
    where: { id: "courseId" in item ? item.courseId : item.projectId },
    select: { title: true, createdById: true, organization: { select: { id: true, slug: true } } },
  });
  if (!organization) throw new Error("staff decide about courses and projects only");
  const team = await tx.membership.findMany({
    where: {
      organizationId: organization.id,
      status: "ACTIVE",
      OR: [
        { role: { in: rolesWith("studio.edit") } },
        ...(createdById ? [{ userId: createdById, role: { in: rolesWith("content.edit") } }] : []),
      ],
    },
    select: { userId: true },
  });
  const page = "courseId" in item ? `courses/${item.courseId}` : `projects/${item.projectId}`;
  await notify(tx, team.map(({ userId }) => ({
    userId,
    kind: "studio" as const,
    category: "CONTENT" as const,
    ...words(title),
    actionUrl: `/studio/${organization.slug}/${page}`,
  })));
  return organization;
}

/** Tells the studio that staff approved it. `version` is the number of a project's version. */
export const tellOnSale = (tx: Tx, item: ModeratedItem, version = 1) =>
  tellStudio(tx, item, (title) =>
    version > 1
      ? {
          title: `Version ${version} of ${title} is on sale`,
          body: "We approved it. New students get this version, and projects that have begun stay as they are.",
        }
      : { title: `${title} is on sale`, body: "We approved it, and people can get it from now on." },
  );

/** Stores the reason of a refusal or a take-down and tells the studio. */
export async function recordDecision(
  tx: Tx,
  input: { item: ModeratedItem; kind: ContentDecisionKind; reason: string; staffId: string },
) {
  const { item, kind, reason, staffId } = input;
  const text = DECISION_TEXT[kind];
  const organization = await tellStudio(tx, item, (title) => ({
    title: `${title} ${text.title}`,
    body: `${reason}\n${text.next}`,
  }));
  await tx.contentDecision.create({
    data: { organizationId: organization.id, ...item, kind, reason, decidedById: staffId },
  });
  return organization;
}

/** The last refusal or take-down since the item was last approved, or null. */
export async function lastDecision(item: ModeratedItem, approvedAt: Date | null) {
  return db.contentDecision.findFirst({
    where: { ...item, ...(approvedAt ? { createdAt: { gt: approvedAt } } : {}) },
    orderBy: { createdAt: "desc" },
    select: { kind: true, reason: true, createdAt: true },
  });
}

/** Empties every cached list that could still show an item taken off sale. */
export function refreshCatalogue(organizationSlug: string) {
  revalidateTag("catalog", { expire: 0 });
  revalidateTag(HERO_SHOWCASE_TAG, { expire: 0 });
  revalidatePath(`/c/${organizationSlug}`);
}
