"use server";

import { revalidatePath } from "next/cache";

import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { closeChanges, recordDecision, refreshCatalogue } from "@/lib/moderation";
import { notify } from "@/lib/notices";
import { ActionError, adminActionClient } from "@/lib/safe-action";
import {
  markChangeSeenSchema,
  REMOVAL_REASONS,
  removeDiscussionSchema,
  takeOfflineSchema,
} from "@/lib/validation/moderation";

/**
 * Staff take a published course or project off sale. It leaves the catalogue at once, carts and open checkouts can no
 * longer buy it (`offSaleItemWhere` in `src/lib/commerce/reservations.ts`), and people who have it keep it. Only a new
 * approval puts it back.
 */
export const takeOffline = adminActionClient
  .inputSchema(takeOfflineSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { itemType, itemId, reason } = parsedInput;
    const course = itemType === "COURSE";
    const item = course ? { courseId: itemId } : { projectId: itemId };
    const staffId = ctx.session.user.id;
    const organization = await db.$transaction(async (tx) => {
      const { count } = await tx.product.updateMany({
        where: { id: itemId, type: itemType, status: "PUBLISHED" },
        data: { status: "DRAFT" },
      });
      if (count !== 1) throw new ActionError("This is not on sale any more. Reload the page.");
      const organization = await recordDecision(tx, { item, kind: "TAKEN_DOWN", reason, staffId });
      await closeChanges(tx, item, staffId);
      await writeAudit(tx, {
        actorId: staffId,
        actorKind: "ADMIN",
        organizationId: organization.id,
        action: `${itemType.toLowerCase()}.taken_down`,
        entityType: course ? "Course" : "Project",
        entityId: itemId,
        changes: [{ field: "status", before: "PUBLISHED", after: "DRAFT" }],
      });
      return organization;
    });
    refreshCatalogue(organization.slug);
    revalidatePath("/admin/moderation");
    return { ok: true };
  });

/** Takes a changed item off the staff list. What was changed after staff loaded the page stays on it. */
export const markChangeSeen = adminActionClient
  .inputSchema(markChangeSeenSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { changeId: id, lastChangedAt } = parsedInput;
    await db.$transaction(async (tx) => {
      const { count } = await tx.contentChange.updateMany({
        where: { id, seenAt: null, lastChangedAt },
        data: { seenAt: new Date(), seenById: ctx.session.user.id },
      });
      if (count !== 1) {
        throw new ActionError("It was changed again, or someone else marked it. Reload the page.");
      }
      const { organizationId, kinds } = await tx.contentChange.findUniqueOrThrow({ where: { id } });
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId,
        action: "content.change_seen",
        entityType: "ContentChange",
        entityId: id,
        changes: [{ field: "kinds", after: kinds.join(",") }],
      });
    });
    revalidatePath("/admin/moderation");
    return { ok: true };
  });

/** Removes one question with its discussion, or one reply. The text stays in the database and nobody can open it. */
export const removeDiscussion = adminActionClient
  .inputSchema(removeDiscussionSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { what, id, reason } = parsedInput;
    const removed = await db.$transaction(async (tx) => {
      const gone = new ActionError("This has already been removed.");
      const visible = { id, status: { not: "REMOVED" as const } };
      let post: { threadId: string; authorId: string } | null = null;
      if (what === "POST") {
        const { count } = await tx.discussionPost.updateMany({
          where: visible,
          data: { status: "REMOVED" },
        });
        if (count !== 1) throw gone;
        post = await tx.discussionPost.findUniqueOrThrow({
          where: { id },
          select: { threadId: true, authorId: true },
        });
        // A removed answer answers nothing.
        const answered = { id: post.threadId, acceptedPostId: id };
        await tx.discussionThread.updateMany({
          where: { ...answered, status: "RESOLVED" },
          data: { status: "OPEN" },
        });
        await tx.discussionThread.updateMany({ where: answered, data: { acceptedPostId: null } });
        await tx.discussionThread.update({
          where: { id: post.threadId },
          data: { replyCount: { decrement: 1 } },
        });
      } else {
        const { count } = await tx.discussionThread.updateMany({
          where: visible,
          data: { status: "REMOVED" },
        });
        if (count !== 1) throw gone;
      }
      const thread = await tx.discussionThread.findUniqueOrThrow({
        where: { id: post?.threadId ?? id },
        select: { id: true, courseId: true, organizationId: true, authorId: true },
      });
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: thread.organizationId,
        action: post ? "discussion.post_removed" : "discussion.thread_removed",
        entityType: post ? "DiscussionPost" : "DiscussionThread",
        entityId: id,
        changes: [{ field: "reason", after: reason }],
      });
      await notify(tx, {
        userId: post?.authorId ?? thread.authorId,
        kind: "case",
        category: "DISCUSSION",
        title: post ? "We removed your reply" : "We removed your question",
        body: `${REMOVAL_REASONS[reason]}. If you don't agree, write to us on the complaints page.`,
        actionUrl: "/complaints",
      });
      return thread;
    });
    const list = `/learn/courses/${removed.courseId}/discussions`;
    revalidatePath(list);
    revalidatePath(`${list}/${removed.id}`);
    return { ok: true };
  });
