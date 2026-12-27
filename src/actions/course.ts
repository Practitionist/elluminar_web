"use server";

import { revalidatePath } from "next/cache";

import type { CatalogVisibility, PublishStatus } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import { canSell } from "@/lib/auth/tenant-access";
import { isPublicItem } from "@/lib/catalog-visibility";
import { amountInputToMinor } from "@/lib/commerce/amounts";
import { saveListPrice } from "@/lib/commerce/list-price";
import { lockNameable, NAMING_ROLES, notifyNamed } from "@/lib/content-names";
import { db } from "@/lib/db";
import { lessonBodyForType, videoAssetIdForLessonType } from "@/lib/learning/lesson-fields";
import { findEmptyQuizLesson } from "@/lib/learning/quiz";
import { answerKeyChanged, correctIndexesProblem } from "@/lib/learning/quiz-authoring";
import { isForeignKeyViolation } from "@/lib/prisma-error";
import { ActionError, adminActionClient, studioActionClient } from "@/lib/safe-action";
import { clearVideos, giveUpUploads, takeVideosOffLessons } from "@/lib/video/assets";
import {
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

const editorClient = studioActionClient(["ORG_OWNER", "ORG_ADMIN", "ORG_INSTRUCTOR"]);

async function assertCourseInTenant(courseId: string, organizationId: string) {
  const course = await db.course.findFirst({ where: { id: courseId, organizationId } });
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
    const dup = await db.course.findFirst({
      where: { organizationId: ctx.tenant.id, slug: parsedInput.slug },
      select: { id: true },
    });
    if (dup) throw new ActionError("A course with that slug already exists.");
    const course = await db.course.create({
      data: {
        organizationId: ctx.tenant.id,
        createdById: ctx.session.user.id,
        title: parsedInput.title,
        slug: parsedInput.slug,
        subtitle: parsedInput.subtitle,
        level: parsedInput.level,
        categoryId: parsedInput.categoryId || null,
        sections: { create: [{ title: "Getting started", position: 0 }] },
      },
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/courses`);
    return { courseId: course.id };
  });

export const updateCourseSettings = editorClient
  .inputSchema(updateCourseSettingsSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);
    await db.course.update({
      where: { id: parsedInput.courseId, organizationId: ctx.tenant.id },
      data: {
        title: parsedInput.title,
        subtitle: parsedInput.subtitle,
        description: parsedInput.description ?? undefined,
        level: parsedInput.level,
        categoryId: parsedInput.categoryId || null,
        tags: parsedInput.tags,
        outcomes: parsedInput.outcomes,
        prerequisites: parsedInput.prerequisites,
        language: parsedInput.language,
        visibility: parsedInput.visibility,
        selfPacedEnabled: parsedInput.selfPacedEnabled,
        liveEnabled: parsedInput.liveEnabled,
        estimatedMinutes:
          parsedInput.estimatedHours != null ? Math.round(parsedInput.estimatedHours * 60) : null,
        certificateEnabled: parsedInput.certificateEnabled,
      },
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    revalidatePath(`/c/${ctx.tenant.slug}`);
    return { ok: true };
  });

/**
 * Replaces the names on the course's page. Like the title, it takes effect at once, without another
 * staff review.
 */
export const setCourseInstructors = studioActionClient(NAMING_ROLES)
  .inputSchema(setCourseInstructorsSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { courseId, userIds } = parsedInput;
    const organizationId = ctx.tenant.id;
    await db.$transaction(async (tx) => {
      // Two people saving at once take turns.
      const [course] = await tx.$queryRaw<
        Array<{ title: string; status: PublishStatus; visibility: CatalogVisibility }>
      >`SELECT "title", "status"::text AS "status", "visibility"::text AS "visibility" FROM "courses"
        WHERE "id" = ${courseId}::uuid AND "organization_id" = ${organizationId}::uuid FOR UPDATE`;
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
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${courseId}`);
    return { ok: true };
  });

export const upsertSection = editorClient
  .inputSchema(upsertSectionSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);
    if (parsedInput.sectionId) {
      const { count } = await db.courseSection.updateMany({
        where: {
          id: parsedInput.sectionId,
          courseId: parsedInput.courseId,
          organizationId: ctx.tenant.id,
        },
        data: { title: parsedInput.title, description: parsedInput.description },
      });
      if (count !== 1) throw new ActionError("Section not found.");
    } else {
      const last = await db.courseSection.findFirst({
        where: { courseId: parsedInput.courseId },
        orderBy: { position: "desc" },
      });
      await db.courseSection.create({
        data: {
          organizationId: ctx.tenant.id,
          courseId: parsedInput.courseId,
          title: parsedInput.title,
          description: parsedInput.description,
          position: (last?.position ?? -1) + 1,
        },
      });
    }
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { ok: true };
  });

export const upsertLesson = editorClient
  .inputSchema(upsertLessonSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);

    // A pasted link. An uploaded video reaches its lesson in `src/lib/video/assets.ts`, never through this form.
    let videoAssetId: string | undefined;
    if (parsedInput.type === "VIDEO" && parsedInput.externalVideoUrl) {
      const asset = await db.videoAsset.create({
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
      labRef: parsedInput.labRef || undefined,
    };

    let lessonId = parsedInput.lessonId;
    if (lessonId) {
      const where = { id: lessonId, ...lessonInCourse(parsedInput.courseId, ctx.tenant.id) };
      const videos = await db.$transaction(async (tx) => {
        const before = await tx.lesson.findFirst({
          where,
          select: { id: true, videoAsset: { select: { id: true, provider: true } } },
        });
        if (!before) throw new ActionError("Lesson not found.");
        const keepsVideo = data.videoAssetId === undefined;
        const givenUp = keepsVideo
          ? []
          : await giveUpUploads(tx, { organizationId: ctx.tenant.id, targetLessonId: before.id });
        const hosted = keepsVideo && before.videoAsset && before.videoAsset.provider !== "EXTERNAL";
        const { count } = await tx.lesson.updateMany({
          where,
          // The length of an uploaded video is measured, not typed.
          data: hosted ? { ...data, durationSec: undefined } : data,
        });
        if (count !== 1) throw new ActionError("Lesson not found.");
        return { givenUp, detached: !keepsVideo && before.videoAsset ? [before.videoAsset.id] : [] };
      });
      await clearVideos(videos);
    } else {
      // The section is caller-supplied too: without this a lesson could be
      // planted in another organization's course while carrying this course's id.
      const section = await db.courseSection.findFirst({
        where: {
          id: parsedInput.sectionId,
          courseId: parsedInput.courseId,
          organizationId: ctx.tenant.id,
          archivedAt: null,
        },
        select: { id: true },
      });
      if (!section) throw new ActionError("Section not found.");
      const last = await db.lesson.findFirst({
        where: { sectionId: section.id, archivedAt: null },
        orderBy: { position: "desc" },
      });
      const lesson = await db.lesson.create({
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
        await db.quiz.create({
          data: { organizationId: ctx.tenant.id, lessonId, title: parsedInput.title },
        });
      }
      if (parsedInput.type === "ASSIGNMENT") {
        await db.courseAssignment.create({
          data: {
            organizationId: ctx.tenant.id,
            lessonId,
            title: parsedInput.title,
            instructions: "",
          },
        });
      }
    }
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
        await db.$transaction([
          db.courseSection.update({
            where: { id: section.id, courseId: section.courseId },
            data: { position: neighbor.position },
          }),
          db.courseSection.update({
            where: { id: neighbor.id, courseId: section.courseId },
            data: { position: section.position },
          }),
        ]);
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
        await db.$transaction([
          db.lesson.update({
            where: { id: lesson.id, sectionId: lesson.sectionId },
            data: { position: neighbor.position },
          }),
          db.lesson.update({
            where: { id: neighbor.id, sectionId: lesson.sectionId },
            data: { position: lesson.position },
          }),
        ]);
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
    const lessons = await db.lesson.findMany({
      where: {
        ...(parsedInput.kind === "SECTION" ? { sectionId: parsedInput.id } : { id: parsedInput.id }),
        ...lessonInCourse(parsedInput.courseId, ctx.tenant.id),
      },
      select: { id: true },
    });
    // Nobody can open them any more, also when they are only archived, so their videos go.
    const videos = await db.$transaction((tx) =>
      takeVideosOffLessons(tx, ctx.tenant.id, lessons.map((l) => l.id)),
    );
    if (parsedInput.kind === "SECTION") {
      const where = {
        id: parsedInput.id,
        courseId: parsedInput.courseId,
        organizationId: ctx.tenant.id,
        archivedAt: null,
      };
      const count = await deleteOrArchive(
        () => db.courseSection.deleteMany({ where }),
        () =>
          db.$transaction(async (tx) => {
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
        () => db.lesson.deleteMany({ where }),
        () => db.lesson.updateMany({ where, data: { archivedAt: new Date() } }),
      );
      if (count !== 1) throw new ActionError("Lesson not found.");
    }
    await clearVideos(videos);
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { ok: true };
  });

export const setCoursePrice = editorClient
  .inputSchema(setCoursePriceSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertCourseInTenant(parsedInput.courseId, ctx.tenant.id);
    await saveListPrice(
      { courseId: parsedInput.courseId },
      { itemType: "COURSE", courseId: parsedInput.courseId },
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
    const data = {
      name: parsedInput.name,
      slug: parsedInput.slug,
      startsAt: parsedInput.startsAt,
      endsAt: parsedInput.endsAt ?? null,
      enrollmentClosesAt: parsedInput.enrollmentClosesAt ?? null,
      capacity: parsedInput.capacity ?? null,
      status: "OPEN" as const,
    };
    let cohortId = parsedInput.cohortId;
    if (cohortId) {
      const { count } = await db.cohort.updateMany({
        where: {
          id: cohortId,
          courseId: parsedInput.courseId,
          organizationId: ctx.tenant.id,
        },
        data,
      });
      if (count !== 1) throw new ActionError("Cohort not found.");
    } else {
      const cohort = await db.cohort.create({
        data: { ...data, organizationId: ctx.tenant.id, courseId: parsedInput.courseId },
      });
      cohortId = cohort.id;
    }
    if (parsedInput.seatPriceRupees != null) {
      await saveListPrice(
        { cohortId },
        { itemType: "COHORT_SEAT", cohortId },
        { amountMinor: amountInputToMinor(parsedInput.seatPriceRupees) },
      );
    }
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { cohortId };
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
      db.price.findFirst({ where: { courseId: course.id, active: true } }),
    ]);
    if (lessonCount === 0) throw new ActionError("Add at least one lesson first.");
    if (!price) throw new ActionError("Set a price first (₹0 is allowed for free courses).");
    await assertNoEmptyQuiz(course.id);

    // Compare-and-swap: a course already live or awaiting review stays where it
    // is. Unconditionally, a stale submit would pull a PUBLISHED course out of
    // the catalogue and back into the moderation queue.
    const { count } = await db.course.updateMany({
      where: {
        id: course.id,
        organizationId: ctx.tenant.id,
        status: { in: ["DRAFT", "ARCHIVED"] },
      },
      data: { status: "IN_REVIEW" },
    });
    if (count !== 1) throw new ActionError("This course is already live or awaiting review.");
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${course.id}`);
    return { ok: true };
  });

/** Platform moderation: publish or send back to draft. */
export const reviewCourse = adminActionClient
  .inputSchema(reviewCourseSchema)
  .action(async ({ parsedInput, ctx }) => {
    const course = await db.course.findUnique({ where: { id: parsedInput.courseId } });
    if (!course) throw new ActionError("Course not found.");
    // Checked again: the last question can be deleted while the course waits for review.
    if (parsedInput.decision === "PUBLISHED") await assertNoEmptyQuiz(course.id);
    await db.$transaction(async (tx) => {
      const { count } = await tx.course.updateMany({
        where: { id: course.id, status: course.status },
        data: {
          status: parsedInput.decision,
          publishedAt: parsedInput.decision === "PUBLISHED" ? new Date() : course.publishedAt,
        },
      });
      if (count !== 1) throw new ActionError("The course changed meanwhile. Reload and retry.");
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: course.organizationId,
        action: `course.review.${parsedInput.decision.toLowerCase()}`,
        entityType: "Course",
        entityId: course.id,
        changes: [{ field: "status", before: course.status, after: parsedInput.decision }],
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
    await db.quiz.upsert({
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
    });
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
        await db.$transaction(
          async (tx) => {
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
          },
          { timeout: 15_000, maxWait: 5_000 },
        );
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
      const last = await db.quizQuestion.findFirst({
        where: { quizId: quiz.id },
        orderBy: { position: "desc" },
      });
      await db.quizQuestion.create({
        data: {
          ...data,
          organizationId: ctx.tenant.id,
          quizId: quiz.id,
          position: (last?.position ?? -1) + 1,
          options: { createMany: { data: options } },
        },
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
      ({ count } = await db.quizQuestion.deleteMany({
        where: {
          id: parsedInput.questionId,
          quiz: {
            id: parsedInput.quizId,
            lesson: lessonInCourse(parsedInput.courseId, ctx.tenant.id),
          },
        },
      }));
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
    await db.courseAssignment.upsert({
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
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${parsedInput.courseId}`);
    return { ok: true };
  });
