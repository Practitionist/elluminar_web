"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { roleMay } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { tellTeachers } from "@/lib/learning/course-news";
import { requireActiveEnrollment } from "@/lib/learning/enrollment";
import { notify } from "@/lib/notices";
import { ActionError, authActionClient, rateLimit } from "@/lib/safe-action";

const requireEnrolled = (userId: string, courseId: string) =>
  requireActiveEnrollment(userId, courseId, "Join the course to participate.");

export const createThread = authActionClient
  .use(rateLimit("discussion-post"))
  .inputSchema(
    z.object({
      courseId: z.uuid(),
      title: z.string().min(5).max(200),
      body: z.string().min(5).max(10000),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    await requireEnrolled(ctx.session.user.id, parsedInput.courseId);
    const course = await db.course.findUnique({
      where: { id: parsedInput.courseId },
      select: { organizationId: true },
    });
    if (!course) throw new ActionError("Course not found.");
    const thread = await db.$transaction(async (tx) => {
      const { courseId, title, body } = parsedInput;
      const created = await tx.discussionThread.create({
        data: {
          organizationId: course.organizationId,
          scopeType: "COURSE",
          courseId,
          authorId: ctx.session.user.id,
          title,
          body,
          kind: "QUESTION",
        },
      });
      await tellTeachers(
        tx,
        { courseId, studentId: ctx.session.user.id },
        { what: "question", threadId: created.id, title },
      );
      return created;
    });
    revalidatePath(`/learn/courses/${parsedInput.courseId}/discussions`);
    return { threadId: thread.id };
  });

export const replyToThread = authActionClient
  .use(rateLimit("discussion-post"))
  .inputSchema(
    z.object({
      threadId: z.uuid(),
      body: z.string().min(2).max(10000),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const thread = await db.discussionThread.findUnique({
      where: { id: parsedInput.threadId },
      include: { course: { select: { id: true, organizationId: true } } },
    });
    // Only course threads are open for replies. The other scopes (cohort,
    // lesson, project) have no membership rule yet, so they are denied
    // outright — with the missing-thread message, so ids can't be probed.
    if (
      !thread ||
      thread.status === "LOCKED" ||
      thread.status === "REMOVED" ||
      thread.scopeType !== "COURSE" ||
      !thread.course
    ) {
      throw new ActionError("Thread is not open.");
    }
    // Course staff answer without enrolling. Membership alone is not staff:
    // enterprise and university learners hold an `ORG_STUDENT` row, so the role
    // is what counts (same reasoning as `canGrade`).
    const membership = await db.membership.findFirst({
      where: {
        organizationId: thread.course.organizationId,
        userId: ctx.session.user.id,
        status: "ACTIVE",
      },
      select: { role: true },
    });
    if (!roleMay(membership?.role, "students.teach")) {
      await requireEnrolled(ctx.session.user.id, thread.course.id);
    }

    await db.$transaction(async (tx) => {
      // The thread first: one that was removed or locked since it was read above takes no reply.
      const { count } = await tx.discussionThread.updateMany({
        where: { id: thread.id, status: { in: ["OPEN", "RESOLVED"] } },
        data: { replyCount: { increment: 1 }, lastActivityAt: new Date() },
      });
      if (count !== 1) throw new ActionError("Thread is not open.");
      await tx.discussionPost.create({
        data: {
          threadId: thread.id,
          authorId: ctx.session.user.id,
          body: parsedInput.body,
        },
      });
    });

    if (thread.authorId !== ctx.session.user.id) {
      await notify(db, {
        userId: thread.authorId,
        kind: "discussion-reply",
        category: "DISCUSSION",
        title: "New reply to your question",
        body: thread.title,
        actionUrl: `/learn/courses/${thread.courseId}/discussions/${thread.id}`,
      });
    }

    revalidatePath(`/learn/courses/${thread.courseId}/discussions/${thread.id}`);
    return { ok: true };
  });

export const acceptAnswer = authActionClient
  .inputSchema(z.object({ threadId: z.uuid(), postId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    // A locked or removed thread is closed to changes, as it is to replies.
    const thread = await db.discussionThread.findFirst({
      where: { id: parsedInput.threadId, status: { in: ["OPEN", "RESOLVED"] } },
    });
    if (!thread || thread.authorId !== ctx.session.user.id) {
      throw new ActionError("Only the author can accept an answer.");
    }
    // Interactive so a post from another thread rolls the whole thing back —
    // the batch form would have cleared the old answer and resolved the thread
    // before the count could be checked.
    await db.$transaction(async (tx) => {
      // Only a post readers can see: a removed or flagged one must not become
      // the thread's answer. Locked, so staff who remove it at this moment finish first or see it accepted.
      const visible = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM "discussion_posts"
         WHERE "id" = ${parsedInput.postId}::uuid AND "thread_id" = ${thread.id}::uuid AND "status" = 'VISIBLE'
           FOR SHARE`;
      if (visible.length !== 1) throw new ActionError("Answer not found.");
      const { count } = await tx.discussionThread.updateMany({
        where: {
          id: thread.id,
          authorId: ctx.session.user.id,
          status: { in: ["OPEN", "RESOLVED"] },
        },
        data: { status: "RESOLVED", acceptedPostId: parsedInput.postId },
      });
      if (count !== 1) throw new ActionError("Only the author can accept an answer.");
    });
    revalidatePath(`/learn/courses/${thread.courseId}/discussions/${thread.id}`);
    return { ok: true };
  });
