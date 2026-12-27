"use server";

import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { canSell } from "@/lib/auth/tenant-access";
import { isPublicItem } from "@/lib/catalog-visibility";
import { amountInputToMinor } from "@/lib/commerce/amounts";
import { chatsChanged } from "@/lib/chat/sync";
import { requestCohortRefunds } from "@/lib/commerce/cohort-refunds";
import { OWN_LIST_PRICE, saveListPrice } from "@/lib/commerce/list-price";
import { lockNameable, notifyNamed } from "@/lib/content-names";
import { db } from "@/lib/db";
import { cancelCohort as endCohort, createCohort, updateCohort } from "@/lib/learning/cohort-changes";
import { lessonBodyForType, mayBeType, videoAssetIdForLessonType } from "@/lib/learning/lesson-fields";
import { findEmptyQuizLesson } from "@/lib/learning/quiz";
import { answerKeyChanged, correctIndexesProblem } from "@/lib/learning/quiz-authoring";
import { closeChanges, differs, editLessons, noteChange, recordDecision, tellOnSale } from "@/lib/moderation";
import { newProduct } from "@/lib/new-product";
import { isForeignKeyViolation } from "@/lib/prisma-error";
import { lockProduct } from "@/lib/product";
import { ActionError, adminActionClient, tenantActionClient } from "@/lib/safe-action";
import {
  clearVideos,
  giveUpUploads,
  NO_VIDEOS,
  takeVideosOffLessons,
  type UnusedVideos,
} from "@/lib/video/assets";
import {
  cancelCohortSchema,
  createCourseSchema,
  deleteEntitySchema,
  deleteQuizQuestionSchema,
  reorderSchema,
  reviewCourseSchema,
  setCourseInstructorsSchema,
  setCoursePriceSchema,
  submitCourseForReviewSchema,
  updateCourseSettingsSchema,
  upsertAssignmentSchema,
  upsertCohortSchema,
  upsertLessonSchema,
  upsertQuizQuestionSchema,
  upsertQuizSchema,
  upsertSectionSchema,
} from "@/lib/validation/course";

const NO_CODE_LABS = "Code labs can't be added yet.";

const editorClient = tenantActionClient("content.edit");

/** Who did it, for the audit log. Someone who is not on the studio's team is staff. */
const actorOf = (ctx: { session: { user: { id: string } }; membership: unknown }) => ({
  actorId: ctx.session.user.id,
  actorKind: ctx.membership ? ("USER" as const) : ("ADMIN" as const),
});

async function assertCourseInTenant(
  courseId: string,
  organizationId: string,
  client: Pick<Prisma.TransactionClient, "course"> = db,
) {
  const course = await client.course.findFirst({
    where: { id: courseId, organizationId },
    include: { product: { select: { title: true, summary: true } } },
  });
  if (!course) throw new ActionError("Course not found.");
  return course;
}

/** Where-fragment pinning a lesson to a course this organization owns. */
/** A lesson the studio may still edit: in this course and organization, and not archived. */
const lessonInCourse = (courseId: string, organizationId: string) => ({
  courseId,
  organizationId,
  archivedAt: null,
});


async function assertNoEmptyQuiz(courseId: string) {
  const empty = await findEmptyQuizLesson(courseId);
  if (empty) throw new ActionError(`Add at least one question to the quiz “${empty.title}” first.`);
}

export const createCourse = editorClient
  .inputSchema(createCourseSchema)
  .action(async ({ parsedInput, ctx }) => {
    const dup = await db.product.findFirst({
      where: { organizationId: ctx.tenant.id, type: "COURSE", slug: parsedInput.slug },
      select: { id: true },
    });
    if (dup) throw new ActionError("A course with that slug already exists.");
    const course = await db.product.create({
      data: newProduct({
        type: "COURSE",
        organizationId: ctx.tenant.id,
        createdById: ctx.session.user.id,
        title: parsedInput.title,
        slug: parsedInput.slug,
        summary: parsedInput.subtitle,
        categoryId: parsedInput.categoryId || null,
        course: {
          create: {
            level: parsedInput.level,
            sections: { create: [{ title: "Getting started", position: 0 }] },
          },
        },
      }),
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/courses`);
    return { courseId: course.id };
  });

export const updateCourseSettings = editorClient
  .inputSchema(updateCourseSettingsSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { courseId } = parsedInput;
    await db.$transaction(async (tx) => {
      // Read under the lock: another save may have finished just before this one.
      if (!(await lockProduct(tx, courseId, ctx.tenant.id))) throw new ActionError("Course not found.");
      const before = await assertCourseInTenant(courseId, ctx.tenant.id, tx);
      const changedText =
        differs(before.product.summary, parsedInput.subtitle) ||
        (["description", "outcomes", "prerequisites"] as const).some((field) =>
          differs(before[field], parsedInput[field]),
        );
      // One transaction for both rows, so the price history sees one save.
      await tx.product.update({
        where: { id: courseId, type: "COURSE", organizationId: ctx.tenant.id },
        data: {
          title: parsedInput.title,
          summary: parsedInput.subtitle,
          categoryId: parsedInput.categoryId || null,
          tags: parsedInput.tags,
          visibility: parsedInput.visibility,
          course: {
            update: {
              description:
                parsedInput.description === undefined ? undefined : parsedInput.description?.trim() || null,
              level: parsedInput.level,
              outcomes: parsedInput.outcomes,
              prerequisites: parsedInput.prerequisites,
              language: parsedInput.language,
              selfPacedEnabled: parsedInput.selfPacedEnabled,
              liveEnabled: parsedInput.liveEnabled,
              estimatedMinutes:
                parsedInput.estimatedHours != null ? Math.round(parsedInput.estimatedHours * 60) : null,
              certificateEnabled: parsedInput.certificateEnabled,
            },
          },
        },
      });
      await noteChange(tx, {
        organizationId: ctx.tenant.id,
        actorId: ctx.session.user.id,
        item: { courseId },
        kinds: [
          ...(differs(before.product.title, parsedInput.title) ? (["TITLE"] as const) : []),
          ...(changedText ? (["PAGE_TEXT"] as const) : []),
        ],
      });
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    revalidatePath(`/c/${ctx.tenant.slug}`);
    return { ok: true };
  });

/**
 * Replaces the names on the course's page. Like the title, it takes effect at once, without another
 * staff review.
 */
export const setCourseInstructors = tenantActionClient("names.choose")
  .inputSchema(setCourseInstructorsSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { courseId, userIds } = parsedInput;
    const organizationId = ctx.tenant.id;
    await db.$transaction(async (tx) => {
      // Two people saving at once take turns.
      if (!(await lockProduct(tx, courseId, organizationId))) throw new ActionError("Course not found.");
      const course = await tx.product.findFirst({
        where: { id: courseId, type: "COURSE", organizationId },
        select: { title: true, status: true, visibility: true },
      });
      if (!course) throw new ActionError("Course not found.");
      if (!(await lockNameable(tx, organizationId, userIds))) {
        throw new ActionError("Only people on your team who can teach can be named. Reload the page.");
      }
      const before = await tx.courseInstructor.findMany({
        where: { courseId, organizationId },
        orderBy: { position: "asc" },
        select: { userId: true },
      });
      const change = { before: before.map((i) => i.userId).join(","), after: userIds.join(",") };
      if (change.before === change.after) return;
      await tx.courseInstructor.deleteMany({ where: { courseId, organizationId } });
      await tx.courseInstructor.createMany({
        data: userIds.map((userId, position) => ({ organizationId, courseId, userId, position })),
      });
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: ctx.membership ? "USER" : "ADMIN",
        organizationId,
        action: "course.instructors_changed",
        entityType: "Course",
        entityId: courseId,
        changes: [{ field: "instructors", ...change }],
      });
      await noteChange(tx, {
        organizationId,
        actorId: ctx.session.user.id,
        item: { courseId },
        kinds: ["NAMES"],
      });
      await notifyNamed(tx, {
        userIds: userIds.filter((id) => !before.some((i) => i.userId === id)),
        actorId: ctx.session.user.id,
        as: "instructor",
        studio: ctx.tenant.displayName,
        title: course.title,
        published:
          course.status === "PUBLISHED" &&
          isPublicItem({ visibility: course.visibility, organization: ctx.tenant }),
      });
    });
    chatsChanged({ courseId });
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${courseId}`);
    return { ok: true };
  });

export const upsertSection = editorClient
  .inputSchema(upsertSectionSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);
    await editLessons(ctx, parsedInput.courseId, async (tx) => {
      if (parsedInput.sectionId) {
        const { count } = await tx.courseSection.updateMany({
          where: {
            id: parsedInput.sectionId,
            courseId: parsedInput.courseId,
            organizationId: ctx.tenant.id,
          },
          data: { title: parsedInput.title, description: parsedInput.description },
        });
        if (count !== 1) throw new ActionError("Section not found.");
      } else {
        const last = await tx.courseSection.findFirst({
          where: { courseId: parsedInput.courseId },
          orderBy: { position: "desc" },
        });
        await tx.courseSection.create({
          data: {
            organizationId: ctx.tenant.id,
            courseId: parsedInput.courseId,
            title: parsedInput.title,
            description: parsedInput.description,
            position: (last?.position ?? -1) + 1,
          },
        });
      }
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { ok: true };
  });

export const upsertLesson = editorClient
  .inputSchema(upsertLessonSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);

    const { lessonId, videos } = await editLessons(ctx, parsedInput.courseId, async (tx) => {
      // A pasted link. An uploaded video reaches its lesson in `src/lib/video/assets.ts`, never through this form.
      let videoAssetId: string | undefined;
      let videos: UnusedVideos = NO_VIDEOS;
      if (parsedInput.type === "VIDEO" && parsedInput.externalVideoUrl) {
        const asset = await tx.videoAsset.create({
          data: {
            organizationId: ctx.tenant.id,
            provider: "EXTERNAL",
            status: "READY",
            title: parsedInput.title,
            playbackUrl: parsedInput.externalVideoUrl,
            uploadedById: ctx.session.user.id,
          },
        });
        videoAssetId = asset.id;
      }

      const data = {
        type: parsedInput.type,
        title: parsedInput.title,
        isFreePreview: parsedInput.isFreePreview,
        releaseAfterDays: parsedInput.releaseAfterDays ?? null,
        durationSec: parsedInput.durationSec ?? null,
        body: lessonBodyForType(parsedInput.type, parsedInput.body),
        // Editing a VIDEO lesson's title must not detach its video: the column is left alone
        // (undefined) unless a link was pasted.
        videoAssetId:
          parsedInput.lessonId && parsedInput.type === "VIDEO" && !videoAssetId
            ? undefined
            : videoAssetIdForLessonType(parsedInput.type, videoAssetId),
      };

      let lessonId = parsedInput.lessonId;
      if (lessonId) {
        const where = { id: lessonId, ...lessonInCourse(parsedInput.courseId, ctx.tenant.id) };
        const before = await tx.lesson.findFirst({
          where,
          select: { id: true, type: true, videoAsset: { select: { id: true, provider: true } } },
        });
        if (!before) throw new ActionError("Lesson not found.");
        if (!mayBeType(data.type, before.type)) throw new ActionError(NO_CODE_LABS);
        const keepsVideo = data.videoAssetId === undefined;
        if (!keepsVideo) {
          videos = {
            givenUp: await giveUpUploads(tx, { organizationId: ctx.tenant.id, targetLessonId: before.id }),
            detached: before.videoAsset ? [before.videoAsset.id] : [],
          };
        }
        const hosted = keepsVideo && before.videoAsset && before.videoAsset.provider !== "EXTERNAL";
        const { count } = await tx.lesson.updateMany({
          where,
          // The length of an uploaded video is measured, not typed.
          data: hosted ? { ...data, durationSec: undefined } : data,
        });
        if (count !== 1) throw new ActionError("Lesson not found.");
      } else {
        if (!mayBeType(data.type)) throw new ActionError(NO_CODE_LABS);
        // The section is caller-supplied too: without this a lesson could be
        // planted in another organization's course while carrying this course's id.
        const section = await tx.courseSection.findFirst({
          where: {
            id: parsedInput.sectionId,
            courseId: parsedInput.courseId,
            organizationId: ctx.tenant.id,
            archivedAt: null,
          },
          select: { id: true },
        });
        if (!section) throw new ActionError("Section not found.");
        const last = await tx.lesson.findFirst({
          where: { sectionId: section.id, archivedAt: null },
          orderBy: { position: "desc" },
        });
        const lesson = await tx.lesson.create({
          data: {
            ...data,
            organizationId: ctx.tenant.id,
            sectionId: section.id,
            courseId: parsedInput.courseId,
            position: (last?.position ?? -1) + 1,
          },
        });
        lessonId = lesson.id;
        if (parsedInput.type === "QUIZ") {
          await tx.quiz.create({
            data: { organizationId: ctx.tenant.id, lessonId, title: parsedInput.title },
          });
        }
        if (parsedInput.type === "ASSIGNMENT") {
          await tx.courseAssignment.create({
            data: {
              organizationId: ctx.tenant.id,
              lessonId,
              title: parsedInput.title,
              instructions: "",
            },
          });
        }
      }
      return { lessonId, videos };
    });
    await clearVideos(videos);
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { lessonId };
  });

export const reorderEntity = editorClient
  .inputSchema(reorderSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);
    if (parsedInput.kind === "SECTION") {
      const section = await db.courseSection.findFirst({
        where: {
          id: parsedInput.id,
          courseId: parsedInput.courseId,
          organizationId: ctx.tenant.id,
        },
      });
      if (!section) throw new ActionError("Section not found.");
      const neighbor = await db.courseSection.findFirst({
        where: {
          courseId: section.courseId,
          archivedAt: null,
          position:
            parsedInput.direction === "UP"
              ? { lt: section.position }
              : { gt: section.position },
        },
        orderBy: { position: parsedInput.direction === "UP" ? "desc" : "asc" },
      });
      if (neighbor) {
        await editLessons(ctx, parsedInput.courseId, async (tx) => {
          await tx.courseSection.update({
            where: { id: section.id, courseId: section.courseId },
            data: { position: neighbor.position },
          });
          await tx.courseSection.update({
            where: { id: neighbor.id, courseId: section.courseId },
            data: { position: section.position },
          });
        });
      }
    } else {
      const lesson = await db.lesson.findFirst({
        where: { id: parsedInput.id, ...lessonInCourse(parsedInput.courseId, ctx.tenant.id) },
      });
      if (!lesson) throw new ActionError("Lesson not found.");
      const neighbor = await db.lesson.findFirst({
        where: {
          sectionId: lesson.sectionId,
          archivedAt: null,
          position:
            parsedInput.direction === "UP"
              ? { lt: lesson.position }
              : { gt: lesson.position },
        },
        orderBy: { position: parsedInput.direction === "UP" ? "desc" : "asc" },
      });
      if (neighbor) {
        await editLessons(ctx, parsedInput.courseId, async (tx) => {
          await tx.lesson.update({
            where: { id: lesson.id, sectionId: lesson.sectionId },
            data: { position: neighbor.position },
          });
          await tx.lesson.update({
            where: { id: neighbor.id, sectionId: lesson.sectionId },
            data: { position: lesson.position },
          });
        });
      }
    }
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { ok: true };
  });

/**
 * Deletes course content nobody has used. Once a learner has progress, attempts or submissions on it
 * the database refuses the delete, and it is archived instead: hidden everywhere, history kept.
 */
async function deleteOrArchive(
  remove: () => Promise<{ count: number }>,
  archive: () => Promise<{ count: number }>,
): Promise<number> {
  try {
    return (await remove()).count;
  } catch (err) {
    if (!isForeignKeyViolation(err)) throw err;
    return (await archive()).count;
  }
}

export const deleteEntity = editorClient
  .inputSchema(deleteEntitySchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);
    let videos: UnusedVideos = NO_VIDEOS;
    /**
     * One attempt to delete or archive. Nobody can open these lessons any more, also when they are only archived, so
     * their videos go in the same step.
     */
    const editWithoutVideos = (edit: Parameters<typeof editLessons<{ count: number }>>[2]) =>
      editLessons(ctx, parsedInput.courseId, async (tx) => {
        const lessons = await tx.lesson.findMany({
          where: {
            ...(parsedInput.kind === "SECTION" ? { sectionId: parsedInput.id } : { id: parsedInput.id }),
            ...lessonInCourse(parsedInput.courseId, ctx.tenant.id),
          },
          select: { id: true },
        });
        videos = await takeVideosOffLessons(tx, ctx.tenant.id, lessons.map((l) => l.id));
        return edit(tx);
      });
    if (parsedInput.kind === "SECTION") {
      const where = {
        id: parsedInput.id,
        courseId: parsedInput.courseId,
        organizationId: ctx.tenant.id,
        archivedAt: null,
      };
      const count = await deleteOrArchive(
        () => editWithoutVideos((tx) => tx.courseSection.deleteMany({ where })),
        () =>
          editWithoutVideos(async (tx) => {
            const archivedAt = new Date();
            const section = await tx.courseSection.updateMany({ where, data: { archivedAt } });
            await tx.lesson.updateMany({
              where: {
                sectionId: parsedInput.id,
                ...lessonInCourse(parsedInput.courseId, ctx.tenant.id),
              },
              data: { archivedAt },
            });
            return section;
          }),
      );
      if (count !== 1) throw new ActionError("Section not found.");
    } else {
      const where = {
        id: parsedInput.id,
        ...lessonInCourse(parsedInput.courseId, ctx.tenant.id),
      };
      const count = await deleteOrArchive(
        () => editWithoutVideos((tx) => tx.lesson.deleteMany({ where })),
        () =>
          editWithoutVideos((tx) => tx.lesson.updateMany({ where, data: { archivedAt: new Date() } })),
      );
      if (count !== 1) throw new ActionError("Lesson not found.");
    }
    await clearVideos(videos);
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { ok: true };
  });

export const setCoursePrice = tenantActionClient("prices.set")
  .inputSchema(setCoursePriceSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);
    await saveListPrice(
      { productId: parsedInput.courseId, productType: "COURSE" },
      {
        amountMinor: amountInputToMinor(parsedInput.amountRupees),
        compareAtMinor:
          parsedInput.compareAtRupees != null ? amountInputToMinor(parsedInput.compareAtRupees) : null,
      },
    );
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { ok: true };
  });

export const upsertCohort = editorClient
  .inputSchema(upsertCohortSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);
    const owner = { courseId: parsedInput.courseId, organizationId: ctx.tenant.id };
    const data = {
      name: parsedInput.name,
      slug: parsedInput.slug,
      startsAt: parsedInput.startsAt,
      endsAt: parsedInput.endsAt ?? null,
      enrollmentClosesAt: parsedInput.enrollmentClosesAt ?? null,
      capacity: parsedInput.capacity ?? null,
    };
    let { cohortId } = parsedInput;
    if (cohortId) await updateCohort({ ...owner, cohortId }, data, actorOf(ctx));
    else cohortId = await createCohort(owner, data);
    chatsChanged({ cohortId });
    if (parsedInput.seatPriceRupees != null) {
      await saveListPrice(
        { productId: parsedInput.courseId, productType: "COURSE", cohortId },
        { amountMinor: amountInputToMinor(parsedInput.seatPriceRupees) },
      );
    }
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { cohortId };
  });

/** The studio's owner or admin, or staff, cancel a cohort for good. Repeating it only looks after the refunds again. */
export const cancelCohort = tenantActionClient("cohorts.cancel")
  .inputSchema(cancelCohortSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { courseId, cohortId, reason } = parsedInput;
    await endCohort({ courseId, cohortId, organizationId: ctx.tenant.id }, reason, actorOf(ctx));
    chatsChanged({ cohortId });
    // The cohort is cancelled by now. What fails here is made by the next sweep.
    await requestCohortRefunds(cohortId).catch((err) =>
      Sentry.captureException(err, { tags: { area: "refund" }, extra: { cohortId } }),
    );
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${courseId}`);
    revalidatePath(`/studio/${ctx.tenant.slug}/cohorts`);
    return { ok: true };
  });

export const submitCourseForReview = editorClient
  .inputSchema(submitCourseForReviewSchema)
  .action(async ({ parsedInput, ctx }) => {
    const course = await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);
    if (!canSell(ctx.tenant)) {
      throw new ActionError("Your studio must be approved before publishing.");
    }
    const [lessonCount, price] = await Promise.all([
      db.lesson.count({ where: { courseId: course.id, archivedAt: null } }),
      db.price.findFirst({ where: { productId: course.id, ...OWN_LIST_PRICE } }),
    ]);
    if (lessonCount === 0) throw new ActionError("Add at least one lesson first.");
    if (!price) throw new ActionError("Set a price first (₹0 is allowed for free courses).");
    await assertNoEmptyQuiz(course.id);

    // Compare-and-swap: a course already live or awaiting review stays where it
    // is. Unconditionally, a stale submit would pull a PUBLISHED course out of
    // the catalogue and back into the moderation queue.
    const { count } = await db.product.updateMany({
      where: {
        id: course.id,
        type: "COURSE",
        organizationId: ctx.tenant.id,
        status: { in: ["DRAFT", "ARCHIVED"] },
      },
      data: { status: "IN_REVIEW" },
    });
    if (count !== 1) throw new ActionError("This course is already live or awaiting review.");
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${course.id}`);
    return { ok: true };
  });

const REVIEWED_MEANWHILE =
  "The studio changed this course after you opened the page, or it is not waiting any more. Reload the page to see what changed.";

/** Staff approve the course they read, or send it back with a reason. */
export const reviewCourse = adminActionClient
  .inputSchema(reviewCourseSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { decision, seen } = parsedInput;
    const staffId = ctx.session.user.id;
    const course = await db.product.findUnique({
      where: { id: parsedInput.courseId, type: "COURSE" },
    });
    if (!course) throw new ActionError("Course not found.");
    // Checked again: the last question can be deleted while the course waits for review.
    if (decision === "PUBLISHED") await assertNoEmptyQuiz(course.id);
    await db.$transaction(async (tx) => {
      const { count } = await tx.product.updateMany({
        where: { id: course.id, type: "COURSE", status: "IN_REVIEW", updatedAt: seen.updatedAt },
        data: {
          status: decision,
          ...(decision === "PUBLISHED" ? { publishedAt: new Date() } : {}),
        },
      });
      if (count !== 1) throw new ActionError(REVIEWED_MEANWHILE);
      const item = { courseId: course.id };
      if (parsedInput.decision === "PUBLISHED") {
        // The update above holds the course, so no lesson changes between this check and the approval.
        const changed = await tx.contentChange.findFirst({ where: { ...item, seenAt: null } });
        if (changed && changed.lastChangedAt.getTime() !== seen.changedAt?.getTime()) {
          throw new ActionError(REVIEWED_MEANWHILE);
        }
        await closeChanges(tx, item, staffId);
        await tellOnSale(tx, item);
      } else {
        await recordDecision(tx, { item, kind: "SENT_BACK", reason: parsedInput.reason, staffId });
      }
      await writeAudit(tx, {
        actorId: staffId,
        actorKind: "ADMIN",
        organizationId: course.organizationId,
        action: `course.review.${decision.toLowerCase()}`,
        entityType: "Course",
        entityId: course.id,
        changes: [{ field: "status", before: "IN_REVIEW", after: decision }],
      });
    });
    revalidatePath("/admin/moderation");
    return { ok: true };
  });

// ── Quiz & assignment authoring ─────────────────────────────────────

export const upsertQuiz = editorClient
  .inputSchema(upsertQuizSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);
    // Only a QUIZ lesson takes a quiz; on any other type it is unreachable, and
    // the lesson's own completion rule would no longer match its content.
    const lesson = await db.lesson.findFirst({
      where: {
        id: parsedInput.lessonId,
        type: "QUIZ",
        ...lessonInCourse(parsedInput.courseId, ctx.tenant.id),
      },
      select: { id: true },
    });
    if (!lesson) throw new ActionError("Lesson not found.");
    await editLessons(ctx, parsedInput.courseId, (tx) =>
      tx.quiz.upsert({
        where: { lessonId: lesson.id },
        update: {
          title: parsedInput.title,
          passBps: parsedInput.passPct * 100,
          maxAttempts: parsedInput.maxAttempts ?? null,
          timeLimitSec: parsedInput.timeLimitSec ?? null,
          drawCount: parsedInput.drawCount ?? null,
          shuffleQuestions: parsedInput.shuffleQuestions,
          showAnswers: parsedInput.showAnswers,
        },
        create: {
          organizationId: ctx.tenant.id,
          lessonId: lesson.id,
          title: parsedInput.title,
          passBps: parsedInput.passPct * 100,
          maxAttempts: parsedInput.maxAttempts ?? null,
          timeLimitSec: parsedInput.timeLimitSec ?? null,
          drawCount: parsedInput.drawCount ?? null,
          shuffleQuestions: parsedInput.shuffleQuestions,
          showAnswers: parsedInput.showAnswers,
        },
      }),
    );
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { ok: true };
  });

export const upsertQuizQuestion = editorClient
  .inputSchema(upsertQuizQuestionSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);

    // Grading needs exactly one correct option for single-answer types and at
    // least one for multi-choice; any other key can never be answered right.
    const keyProblem = correctIndexesProblem(
      parsedInput.type,
      parsedInput.options.length,
      parsedInput.correctIndexes,
    );
    if (keyProblem) throw new ActionError(keyProblem);

    const isText = parsedInput.type === "SHORT_TEXT";
    const data = {
      type: parsedInput.type,
      prompt: parsedInput.prompt,
      correctText: isText ? (parsedInput.correctText ?? "") : null,
      points: parsedInput.points,
      explanation: parsedInput.explanation,
      poolTag: parsedInput.poolTag || null,
    };
    const options = isText
      ? []
      : parsedInput.options.map((label, position) => ({
          position,
          label,
          isCorrect: parsedInput.correctIndexes.includes(position),
        }));

    // A quiz is owned through its lesson; a standalone quiz (no lesson) has no
    // course to authorize against, so it is never editable from here.
    const quizInCourse = {
      id: parsedInput.quizId,
      lesson: lessonInCourse(parsedInput.courseId, ctx.tenant.id),
    };
    if (parsedInput.questionId) {
      const questionId = parsedInput.questionId;
      const current = await db.quizQuestion.findFirst({
        where: { id: questionId, quiz: quizInCourse },
        select: {
          type: true,
          correctText: true,
          options: { select: { position: true, label: true, isCorrect: true } },
          _count: { select: { answers: true } },
        },
      });
      if (!current) throw new ActionError("Question not found.");
      const answered = current._count.answers > 0;
      // Recorded selections point at option rows: relabelling or re-keying an
      // answered question would silently change what those answers mean.
      if (answered && answerKeyChanged(current, { ...data, options })) {
        throw new ActionError(
          "Students have already answered this question, so its type, options and correct answer can't change. Add a new question instead; you can still edit the wording of the prompt, the points and the explanation.",
        );
      }
      try {
        await editLessons(ctx, parsedInput.courseId, async (tx) => {
          const { count } = await tx.quizQuestion.updateMany({
            where: { id: questionId, quiz: quizInCourse },
            data,
          });
          if (count !== 1) throw new ActionError("Question not found.");
          // An answered question keeps its option rows untouched (the key is
          // unchanged, checked above). An unanswered one has no selections
          // pointing at its options, so they are replaced in two statements.
          if (!answered) {
            await tx.quizOption.deleteMany({ where: { questionId } });
            if (options.length > 0) {
              await tx.quizOption.createMany({
                data: options.map((option) => ({ questionId, ...option })),
              });
            }
          }
        });
      } catch (err) {
        // A learner answered between the check and the write.
        if (isForeignKeyViolation(err)) {
          throw new ActionError("A student just answered this question. Reload and try again.");
        }
        throw err;
      }
    } else {
      const quiz = await db.quiz.findFirst({ where: quizInCourse, select: { id: true } });
      if (!quiz) throw new ActionError("Quiz not found.");
      await editLessons(ctx, parsedInput.courseId, async (tx) => {
        const last = await tx.quizQuestion.findFirst({
          where: { quizId: quiz.id },
          orderBy: { position: "desc" },
        });
        await tx.quizQuestion.create({
          data: {
            ...data,
            organizationId: ctx.tenant.id,
            quizId: quiz.id,
            position: (last?.position ?? -1) + 1,
            options: { createMany: { data: options } },
          },
        });
      });
    }
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { ok: true };
  });

export const deleteQuizQuestion = editorClient
  .inputSchema(deleteQuizQuestionSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);
    let count: number;
    try {
      ({ count } = await editLessons(ctx, parsedInput.courseId, (tx) =>
        tx.quizQuestion.deleteMany({
          where: {
            id: parsedInput.questionId,
            quiz: {
              id: parsedInput.quizId,
              lesson: lessonInCourse(parsedInput.courseId, ctx.tenant.id),
            },
          },
        }),
      ));
    } catch (err) {
      // quiz_answers.question_id is ON DELETE RESTRICT: graded attempts keep
      // the question they were graded against.
      if (isForeignKeyViolation(err)) {
        throw new ActionError(
          "Students have already answered this question, so it can't be deleted: their graded attempts refer to it. Edit its wording instead.",
        );
      }
      throw err;
    }
    if (count !== 1) throw new ActionError("Question not found.");
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { ok: true };
  });

export const upsertAssignment = editorClient
  .inputSchema(upsertAssignmentSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);
    // AUTO has no grading implementation — a submission under it sits SUBMITTED
    // forever with nothing to move it. The select is disabled in the UI too;
    // this is the check that actually holds.
    if (parsedInput.gradingType !== "MANUAL") {
      throw new ActionError(
        "Only instructor grading is available today. Automatic grading isn't implemented yet.",
      );
    }
    const lesson = await db.lesson.findFirst({
      where: {
        id: parsedInput.lessonId,
        type: "ASSIGNMENT",
        ...lessonInCourse(parsedInput.courseId, ctx.tenant.id),
      },
      select: { id: true },
    });
    if (!lesson) throw new ActionError("Lesson not found.");
    await editLessons(ctx, parsedInput.courseId, (tx) =>
      tx.courseAssignment.upsert({
        where: { lessonId: lesson.id },
        update: {
          title: parsedInput.title,
          instructions: parsedInput.instructions,
          gradingType: parsedInput.gradingType,
          maxPoints: parsedInput.maxPoints,
          submissionKinds: parsedInput.submissionKinds,
          allowResubmission: parsedInput.allowResubmission,
        },
        create: {
          organizationId: ctx.tenant.id,
          lessonId: lesson.id,
          title: parsedInput.title,
          instructions: parsedInput.instructions,
          gradingType: parsedInput.gradingType,
          maxPoints: parsedInput.maxPoints,
          submissionKinds: parsedInput.submissionKinds,
          allowResubmission: parsedInput.allowResubmission,
        },
      }),
    );
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { ok: true };
  });
