"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/lib/db";
import { tellTeachers } from "@/lib/learning/course-news";
import { canGrade } from "@/lib/auth/permissions";
import { isPlatformAdmin as isAdminRole } from "@/lib/auth/roles";
import { chatsChanged } from "@/lib/chat/sync";
import { formatIstDate } from "@/lib/ist";
import { leaveFreeCourse } from "@/lib/learning/access-grants";
import { evaluateDeadline } from "@/lib/learning/deadline";
import { accessGrantingEnrollmentWhere, requireActiveEnrollment } from "@/lib/learning/enrollment";
import { OWN_HOMEWORK_MESSAGE } from "@/lib/learning/grading-queue";
import { isLessonUnlocked } from "@/lib/learning/lesson-access";
import { completeLesson, refreshCourseProgress, startLesson } from "@/lib/learning/progress";
import {
  finalizeExpiredQuizAttempts,
  finalizeQuizAttempt,
  saveAttemptAnswers,
} from "@/lib/learning/quiz-attempts";
import { notify } from "@/lib/notices";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { STORAGE_BUCKETS } from "@/lib/storage";
import { ActionError, authActionClient } from "@/lib/safe-action";
import { quizAttemptAnswersSchema, submitAssignmentSchema } from "@/lib/validation/learning";

/** Ends the student's own free access to a course. What was paid for, licensed or given by a programme can't be left here. */
export const leaveCourse = authActionClient
  .inputSchema(z.object({ enrollmentId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    const { enrollmentId } = parsedInput;
    if ((await leaveFreeCourse(ctx.session.user.id, enrollmentId)) === 0) {
      throw new ActionError("You can only leave a course that you joined for free.");
    }
    const { cohortId } = await db.enrollment.findUniqueOrThrow({
      where: { id: enrollmentId, userId: ctx.session.user.id },
      select: { cohortId: true },
    });
    if (cohortId) chatsChanged({ cohortId });
    revalidatePath("/learn");
    return { ok: true };
  });

export const markLessonProgress = authActionClient
  .inputSchema(
    z.object({
      courseId: z.uuid(),
      lessonId: z.uuid(),
      status: z.enum(["IN_PROGRESS", "COMPLETED"]),
      secondsWatched: z.number().int().min(0).optional(),
      lastPositionSec: z.number().int().min(0).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const enrollment = await requireActiveEnrollment(ctx.session.user.id, parsedInput.courseId);
    const lesson = await db.lesson.findFirst({
      where: { id: parsedInput.lessonId, archivedAt: null },
      select: {
        type: true,
        courseId: true,
        releaseAt: true,
        releaseAfterDays: true,
        isFreePreview: true,
      },
    });
    if (!lesson || lesson.courseId !== parsedInput.courseId) {
      throw new ActionError("Lesson not found.");
    }
    // Drip: the player hides a locked lesson, but the action is its own endpoint.
    if (!isLessonUnlocked(lesson, enrollment).unlocked) {
      throw new ActionError("This lesson isn't available yet.");
    }
    // QUIZ/ASSIGNMENT lessons complete only via their own flows (quiz pass /
    // instructor grading), never by self-marking — keeps progress honest.
    if (parsedInput.status === "COMPLETED" && (lesson.type === "QUIZ" || lesson.type === "ASSIGNMENT")) {
      throw new ActionError(
        lesson.type === "ASSIGNMENT"
          ? "This lesson completes when your instructor grades your submission."
          : "This lesson completes when you pass the quiz.",
      );
    }
    if (parsedInput.status === "COMPLETED") {
      await completeLesson(db, enrollment.id, parsedInput.lessonId);
    } else {
      await startLesson(db, enrollment.id, parsedInput.lessonId);
    }
    // Where the player is, which may well be behind a completed lesson's end.
    await db.lessonProgress.updateMany({
      where: { enrollmentId: enrollment.id, lessonId: parsedInput.lessonId },
      data: {
        secondsWatched: parsedInput.secondsWatched,
        lastPositionSec: parsedInput.lastPositionSec,
      },
    });
    const progressBps = await refreshCourseProgress(enrollment.id);
    revalidatePath(`/learn/courses/${parsedInput.courseId}`);
    return { progressPct: Math.round(progressBps / 100) };
  });

/** Starts (or resumes) a quiz attempt with a seeded question draw. */
export const startQuizAttempt = authActionClient
  .inputSchema(z.object({ courseId: z.uuid(), lessonId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    const enrollment = await requireActiveEnrollment(ctx.session.user.id, parsedInput.courseId);
    // The quiz's lesson must belong to the course the learner is enrolled in —
    // otherwise any enrollment opens every quiz on the platform, and a pass
    // would complete a foreign lesson against this enrollment.
    const quiz = await db.quiz.findFirst({
      where: { lessonId: parsedInput.lessonId, lesson: { courseId: parsedInput.courseId, archivedAt: null } },
      include: {
        questions: { orderBy: { position: "asc" } },
        lesson: { select: { releaseAt: true, releaseAfterDays: true, isFreePreview: true } },
      },
    });
    if (!quiz || quiz.questions.length === 0) throw new ActionError("Quiz has no questions.");
    if (quiz.lesson && !isLessonUnlocked(quiz.lesson, enrollment).unlocked) {
      throw new ActionError("This quiz isn't available yet.");
    }

    const userId = ctx.session.user.id;
    // An attempt whose time ran out is graded, not resumed.
    await finalizeExpiredQuizAttempts({ quizId: quiz.id, userId });

    return db.$transaction(async (tx) => {
      // One start at a time per learner: two tabs must not open two attempts, each with a timer.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId}::uuid FOR NO KEY UPDATE`;
      const open = await tx.quizAttempt.findFirst({
        where: { quizId: quiz.id, userId, submittedAt: null },
        orderBy: { attemptNo: "desc" },
      });
      if (open) return { attemptId: open.id };

      const attempts = await tx.quizAttempt.count({ where: { quizId: quiz.id, userId } });
      if (quiz.maxAttempts != null && attempts >= quiz.maxAttempts) {
        throw new ActionError("No attempts left for this quiz.");
      }

      const attempt = await tx.quizAttempt.create({
        data: {
          quizId: quiz.id,
          userId,
          enrollmentId: enrollment.id,
          attemptNo: attempts + 1,
          seed: Math.floor(Math.random() * 2 ** 31),
          maxPoints: 0, // set at submit from the drawn set
          dueAt: quiz.timeLimitSec ? new Date(Date.now() + quiz.timeLimitSec * 1000) : null,
        },
      });
      return { attemptId: attempt.id };
    });
  });

/** Saves answers to an open attempt as the learner gives them, so none depend on the final submit. */
export const saveQuizAnswers = authActionClient
  .inputSchema(quizAttemptAnswersSchema)
  .action(async ({ parsedInput, ctx }) => {
    const saved = await saveAttemptAnswers(
      parsedInput.attemptId,
      ctx.session.user.id,
      parsedInput.answers,
    );
    if (!saved) throw new ActionError("Attempt not found.");
    return saved;
  });

/** Grades an attempt server-side against the drawn question set. */
export const submitQuizAttempt = authActionClient
  .inputSchema(quizAttemptAnswersSchema)
  .action(async ({ parsedInput, ctx }) => {
    const attempt = await db.quizAttempt.findUnique({
      where: { id: parsedInput.attemptId },
      include: { quiz: { select: { lessonId: true, lesson: { select: { courseId: true } } } } },
    });
    if (!attempt || attempt.userId !== ctx.session.user.id) {
      throw new ActionError("Attempt not found.");
    }
    if (attempt.submittedAt) throw new ActionError("Already submitted.");
    // The enrolment was checked when the attempt started, not now: it may have
    // been refunded or expired since, and a pass writes progress (and can issue
    // a certificate) against it. It must still grant access, and to the course
    // the quiz's lesson is actually in.
    const enrollment =
      attempt.enrollmentId && attempt.quiz.lesson
        ? await db.enrollment.findFirst({
            where: {
              id: attempt.enrollmentId,
              userId: ctx.session.user.id,
              courseId: attempt.quiz.lesson.courseId,
              ...accessGrantingEnrollmentWhere(),
            },
            select: { id: true },
          })
        : null;
    if (attempt.quiz.lessonId && !enrollment) {
      throw new ActionError("You're not enrolled in this course.");
    }
    // The countdown in quiz-runner.tsx is a convenience, not a control: once the time is up only
    // the answers saved in time are marked, whatever this call carries.
    const graded = await finalizeQuizAttempt(attempt.id, parsedInput.answers);
    if (!graded) throw new ActionError("Already submitted.");
    return graded;
  });

export const submitAssignment = authActionClient
  .inputSchema(submitAssignmentSchema)
  .action(async ({ parsedInput, ctx }) => {
    const enrollment = await requireActiveEnrollment(ctx.session.user.id, parsedInput.courseId);
    const assignment = await db.courseAssignment.findUnique({
      where: { lessonId: parsedInput.lessonId },
      select: {
        id: true,
        maxPoints: true,
        dueOffsetDays: true,
        allowLate: true,
        allowResubmission: true,
        lesson: { select: { courseId: true, title: true } },
      },
    });
    // The lesson must belong to the course the learner is enrolled in —
    // otherwise a submission would link another course's assignment to this
    // enrollment (and land in the wrong organization's grading queue).
    if (!assignment || assignment.lesson.courseId !== parsedInput.courseId) {
      throw new ActionError("Assignment not found.");
    }

    const text = parsedInput.text?.trim() || undefined;

    // Deadline enforcement: dueAt = enrollment.activatedAt + dueOffsetDays.
    const verdict = evaluateDeadline({
      activatedAt: enrollment.activatedAt,
      dueOffsetDays: assignment.dueOffsetDays,
      allowLate: assignment.allowLate,
    });
    if (verdict.action === "reject") {
      throw new ActionError(
        `The deadline passed ${formatIstDate(verdict.dueAt)} and late submissions are disabled.`,
      );
    }

    const mediaAssetIds = [...new Set(parsedInput.mediaAssetIds ?? [])];
    const hasFiles = mediaAssetIds.length > 0;
    if (!text && !parsedInput.repoUrl && !parsedInput.url && !hasFiles) {
      throw new ActionError("Add your work before submitting.");
    }

    // Validate attached files before writing anything.
    if (hasFiles) {
      const assets = await db.mediaAsset.findMany({
        where: { id: { in: mediaAssetIds } },
        select: { id: true, uploadedById: true, bucket: true, status: true },
      });
      for (const id of mediaAssetIds) {
        const asset = assets.find((a) => a.id === id);
        if (
          !asset ||
          asset.uploadedById !== ctx.session.user.id ||
          asset.bucket !== STORAGE_BUCKETS.submissions
        ) {
          throw new ActionError("One of the attached files is invalid.");
        }
        if (asset.status !== "READY") {
          throw new ActionError("Finish uploading all files first.");
        }
      }
    }

    const prior = await db.assignmentSubmission.count({
      where: { assignmentId: assignment.id, userId: ctx.session.user.id },
    });
    if (prior > 0 && !assignment.allowResubmission) {
      throw new ActionError("Resubmission isn't allowed for this assignment.");
    }

    // Concurrent submits can race on @@unique([assignmentId, userId, attemptNo]).
    // With resubmission allowed, retry with the next slot; without it, the race
    // loser is a duplicate submit and must NOT sneak in as attempt #2.
    const maxTries = assignment.allowResubmission ? 3 : 1;
    let created = false;
    let attemptNo = prior + 1;
    for (let i = 0; i < maxTries && !created; i += 1) {
      try {
        await db.$transaction(async (tx) => {
          const { id: submissionId } = await tx.assignmentSubmission.create({
            data: {
              assignmentId: assignment.id,
              userId: ctx.session.user.id,
              enrollmentId: enrollment.id,
              attemptNo,
              text,
              repoUrl: parsedInput.repoUrl || null,
              url: parsedInput.url || null,
              status: "SUBMITTED",
              submittedAt: new Date(),
              late: verdict.action === "flag-late",
              ...(hasFiles
                ? { files: { create: mediaAssetIds.map((mediaAssetId) => ({ mediaAssetId })) } }
                : {}),
            },
          });
          await tellTeachers(
            tx,
            { courseId: parsedInput.courseId, studentId: ctx.session.user.id },
            { what: "homework", lessonId: parsedInput.lessonId, submissionId, title: assignment.lesson.title },
          );
        });
        created = true;
      } catch (err) {
        // Only recover from the attempt-number unique, never an unrelated index.
        // Prisma 7 + adapter-pg reports the columns under
        // meta.driverAdapterError, not meta.target — see @/lib/prisma-error.
        if (isUniqueViolationOn(err, "attemptNo")) {
          if (!assignment.allowResubmission) {
            throw new ActionError("You've already submitted this assignment.");
          }
          attemptNo += 1;
          continue;
        }
        throw err;
      }
    }
    if (!created) {
      throw new ActionError("Could not save your submission. Please try again.");
    }

    revalidatePath(`/learn/courses/${parsedInput.courseId}`);
    return { ok: true, late: verdict.action === "flag-late" };
  });

/** Instructor grading (studio side). */
export const gradeAssignmentSubmission = authActionClient
  .inputSchema(
    z.object({
      submissionId: z.uuid(),
      scorePoints: z.number().int().min(0),
      feedback: z.string().max(10000).optional(),
      requestResubmission: z.boolean().default(false),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const submission = await db.assignmentSubmission.findUnique({
      where: { id: parsedInput.submissionId },
      include: { assignment: { include: { lesson: { select: { courseId: true } } } } },
    });
    if (!submission) throw new ActionError("Submission not found.");
    // Authorize BEFORE any state/score validation — error text must not leak
    // submission status or assignment config to non-members guessing ids.
    const membership = await db.membership.findFirst({
      where: {
        organizationId: submission.assignment.organizationId,
        userId: ctx.session.user.id,
        status: "ACTIVE",
      },
    });
    // Membership alone is not authority to grade: enterprise and university
    // learners hold an `ORG_STUDENT` row in the buying org (seat claim on
    // sign-in), so the role check is what stops a learner
    // grading a peer. The studio route is already role-gated; this closes the
    // direct server-action call.
    if (
      !canGrade({
        membershipRole: membership?.role,
        isPlatformAdmin: isAdminRole(ctx.session.user.role),
      })
    ) {
      throw new ActionError("Not authorized to grade this.");
    }
    if (submission.userId === ctx.session.user.id) {
      throw new ActionError(OWN_HOMEWORK_MESSAGE);
    }

    // Only pending work is gradeable; grading twice would double-complete.
    if (submission.status !== "SUBMITTED" && submission.status !== "RESUBMIT_REQUESTED") {
      throw new ActionError("This submission was already graded.");
    }
    if (parsedInput.scorePoints > submission.assignment.maxPoints) {
      throw new ActionError(
        `Score can't exceed ${submission.assignment.maxPoints} points for this assignment.`,
      );
    }

    // Conditional transition. Two graders can both read SUBMITTED; if one grades
    // while the other requests changes, an unconditional write can leave the row
    // RESUBMIT_REQUESTED with the lesson already COMPLETED — a credential issued
    // for work still marked as needing changes. Only the writer that actually
    // moved the row off a pending status runs the side effects below.
    const { count: transitioned } = await db.assignmentSubmission.updateMany({
      // Compare-and-swap on the status we actually read. Matching any pending
      // status is not enough: two graders can both read SUBMITTED, and if one
      // requests changes first, the other's decision — made against the stale
      // SUBMITTED — would still land and complete the lesson.
      where: { id: submission.id, status: submission.status },
      data: {
        status: parsedInput.requestResubmission ? "RESUBMIT_REQUESTED" : "GRADED",
        scorePoints: parsedInput.scorePoints,
        feedback: parsedInput.feedback || undefined,
        gradedById: ctx.session.user.id,
        gradedAt: new Date(),
      },
    });
    if (transitioned === 0) throw new ActionError("This submission was already graded.");

    // The grade is recorded either way; it counts as progress only while the enrolment still
    // grants access (it may have been refunded or have expired since the work was handed in).
    const enrolled =
      !parsedInput.requestResubmission &&
      (await db.enrollment.count({
        where: { id: submission.enrollmentId, ...accessGrantingEnrollmentWhere() },
      })) === 1;
    if (enrolled) {
      await completeLesson(db, submission.enrollmentId, submission.assignment.lessonId);
      await refreshCourseProgress(submission.enrollmentId);
    }

    await notify(db, {
      userId: submission.userId,
      kind: "review",
      category: "GRADING",
      title: parsedInput.requestResubmission
        ? "Changes requested on your assignment"
        : "Your assignment was graded",
      body: parsedInput.feedback?.slice(0, 200),
      actionUrl: `/learn/courses/${submission.assignment.lesson.courseId}`,
    });
    return { ok: true, resubmission: parsedInput.requestResubmission };
  });
