"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/lib/db";
import { canGrade , isPlatformAdmin as isAdminRole } from "@/lib/auth/roles";
import { issueCourseCredentialIfEarned } from "@/lib/credentials/issue";
import { isAttemptExpired } from "@/lib/learning/attempt";
import { drawQuizQuestions } from "@/lib/learning/quiz";
import { evaluateDeadline } from "@/lib/learning/deadline";
import { accessGrantingEnrollmentWhere, requireActiveEnrollment } from "@/lib/learning/enrollment";
import { isLessonUnlocked } from "@/lib/learning/lesson-access";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { STORAGE_BUCKETS } from "@/lib/storage";
import { ActionError, authActionClient } from "@/lib/safe-action";
import { submitAssignmentSchema } from "@/lib/validation/learning";

/**
 * Recomputes cached progress (basis points); completes the course + issues the certificate at 100%.
 *
 * Only for an enrolment that grants access, checked again in the write itself: completing sets the
 * status to COMPLETED, which grants access, so without the condition a late grade would hand a
 * refunded or expired learner their course back. Such an enrolment is left exactly as it is.
 */
async function refreshCourseProgress(enrollmentId: string) {
  const enrollment = await db.enrollment.findFirst({
    where: { id: enrollmentId, ...accessGrantingEnrollmentWhere() },
  });
  if (!enrollment) return 0;
  const [totalLessons, completed] = await Promise.all([
    db.lesson.count({ where: { courseId: enrollment.courseId } }),
    // Only this course's lessons count: a progress row for a lesson of another
    // course must not push the numerator to 100% and issue the certificate.
    db.lessonProgress.count({
      where: { enrollmentId, status: "COMPLETED", lesson: { courseId: enrollment.courseId } },
    }),
  ]);
  const progressBps = totalLessons === 0 ? 0 : Math.round((completed * 10000) / totalLessons);
  const isComplete = totalLessons > 0 && completed >= totalLessons;

  const completes = isComplete && !enrollment.completedAt;
  const { count } = await db.enrollment.updateMany({
    where: { id: enrollmentId, ...accessGrantingEnrollmentWhere() },
    data: {
      progressBps,
      lastActivityAt: new Date(),
      ...(completes ? { completedAt: new Date(), status: "COMPLETED" as const } : {}),
    },
  });
  if (count !== 1) return enrollment.progressBps;

  if (completes) {
    await issueCourseCredentialIfEarned(enrollmentId);
    // Program rollup: a completed course may complete a program.
    const { rollupCourseCompletion } = await import(
      "@/lib/enterprise/program-progress"
    );
    await rollupCourseCompletion(enrollmentId);
  }
  return progressBps;
}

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
    const lesson = await db.lesson.findUnique({
      where: { id: parsedInput.lessonId },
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
    await db.lessonProgress.upsert({
      where: {
        enrollmentId_lessonId: {
          enrollmentId: enrollment.id,
          lessonId: parsedInput.lessonId,
        },
      },
      update: {
        status: parsedInput.status,
        secondsWatched: parsedInput.secondsWatched,
        lastPositionSec: parsedInput.lastPositionSec,
        completedAt: parsedInput.status === "COMPLETED" ? new Date() : undefined,
      },
      create: {
        enrollmentId: enrollment.id,
        lessonId: parsedInput.lessonId,
        status: parsedInput.status,
        secondsWatched: parsedInput.secondsWatched ?? 0,
        lastPositionSec: parsedInput.lastPositionSec ?? 0,
        completedAt: parsedInput.status === "COMPLETED" ? new Date() : null,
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
      where: { lessonId: parsedInput.lessonId, lesson: { courseId: parsedInput.courseId } },
      include: {
        questions: { orderBy: { position: "asc" } },
        lesson: { select: { releaseAt: true, releaseAfterDays: true, isFreePreview: true } },
      },
    });
    if (!quiz || quiz.questions.length === 0) throw new ActionError("Quiz has no questions.");
    if (quiz.lesson && !isLessonUnlocked(quiz.lesson, enrollment).unlocked) {
      throw new ActionError("This quiz isn't available yet.");
    }

    const open = await db.quizAttempt.findFirst({
      where: { quizId: quiz.id, userId: ctx.session.user.id, submittedAt: null },
      orderBy: { attemptNo: "desc" },
    });
    if (open) return { attemptId: open.id };

    const attempts = await db.quizAttempt.count({
      where: { quizId: quiz.id, userId: ctx.session.user.id },
    });
    if (quiz.maxAttempts != null && attempts >= quiz.maxAttempts) {
      throw new ActionError("No attempts left for this quiz.");
    }

    const seed = Math.floor(Math.random() * 2 ** 31);
    const attempt = await db.quizAttempt.create({
      data: {
        quizId: quiz.id,
        userId: ctx.session.user.id,
        enrollmentId: enrollment.id,
        attemptNo: attempts + 1,
        seed,
        maxPoints: 0, // set at submit from the drawn set
        dueAt: quiz.timeLimitSec
          ? new Date(Date.now() + quiz.timeLimitSec * 1000)
          : null,
      },
    });
    return { attemptId: attempt.id };
  });

/** Grades an attempt server-side against the drawn question set. */
export const submitQuizAttempt = authActionClient
  .inputSchema(
    z.object({
      attemptId: z.uuid(),
      answers: z.record(
        z.string(),
        z.union([z.number(), z.array(z.number()), z.string()]),
      ),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const attempt = await db.quizAttempt.findUnique({
      where: { id: parsedInput.attemptId },
      include: {
        quiz: {
          include: {
            questions: {
              orderBy: { position: "asc" },
              include: { options: { orderBy: { position: "asc" } } },
            },
            lesson: { select: { courseId: true } },
          },
        },
      },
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
    // The countdown in quiz-runner.tsx is a convenience, not a control: without
    // this check the action can be called directly long after time expired.
    // Small grace window absorbs clock skew and in-flight submits.
    if (isAttemptExpired(attempt.dueAt)) {
      throw new ActionError("Time is up for this attempt.");
    }

    const drawn = drawQuizQuestions(attempt.quiz.questions, attempt.seed, attempt.quiz.drawCount);
    let score = 0;
    let maxPoints = 0;
    const results: Record<string, boolean> = {};
    const answerRows: Array<{
      questionId: string;
      textAnswer: string | null;
      isCorrect: boolean;
      pointsAwarded: number;
      optionIds: string[];
    }> = [];

    for (const q of drawn) {
      maxPoints += q.points;
      const given = parsedInput.answers[q.id];
      // Choice answers are indexes into the position-ordered options.
      const givenIndexes = [
        ...new Set(
          typeof given === "number" ? [given] : Array.isArray(given) ? given : [],
        ),
      ].filter((i) => Number.isInteger(i) && i >= 0 && i < q.options.length);
      const correctIndexes = q.options.flatMap((o, i) => (o.isCorrect ? [i] : []));
      let ok = false;
      if (q.type === "SINGLE_CHOICE" || q.type === "TRUE_FALSE") {
        ok =
          typeof given === "number" &&
          givenIndexes.length === 1 &&
          correctIndexes.length === 1 &&
          givenIndexes[0] === correctIndexes[0];
      } else if (q.type === "MULTI_CHOICE") {
        ok =
          Array.isArray(given) &&
          correctIndexes.length > 0 &&
          [...givenIndexes].sort().join(",") === correctIndexes.join(",");
      } else if (q.type === "SHORT_TEXT") {
        ok =
          typeof given === "string" &&
          given.trim().toLowerCase() === (q.correctText ?? "").trim().toLowerCase();
      }
      if (ok) score += q.points;
      results[q.id] = ok;
      answerRows.push({
        questionId: q.id,
        textAnswer: typeof given === "string" ? given : null,
        isCorrect: ok,
        pointsAwarded: ok ? q.points : 0,
        optionIds: givenIndexes.map((i) => q.options[i]!.id),
      });
    }

    const passed = maxPoints > 0 && score * 10000 >= attempt.quiz.passBps * maxPoints;
    // Compare-and-swap: two submits of one attempt grade it once. Answers are
    // written in a fixed three statements, not one round trip per question: the
    // database is a long RTT away and a quiz can draw up to 200 questions.
    await db.$transaction(
      async (tx) => {
        const { count } = await tx.quizAttempt.updateMany({
          where: { id: attempt.id, submittedAt: null },
          data: {
            submittedAt: new Date(),
            gradedAt: new Date(),
            scorePoints: score,
            maxPoints,
            passed,
          },
        });
        if (count !== 1) throw new ActionError("Already submitted.");
        if (answerRows.length === 0) return;
        const answers = await tx.quizAnswer.createManyAndReturn({
          data: answerRows.map((row) => ({
            attemptId: attempt.id,
            questionId: row.questionId,
            textAnswer: row.textAnswer,
            isCorrect: row.isCorrect,
            pointsAwarded: row.pointsAwarded,
          })),
          select: { id: true, questionId: true },
        });
        const answerIdByQuestion = new Map(answers.map((a) => [a.questionId, a.id]));
        const selections = answerRows.flatMap((row) =>
          row.optionIds.map((optionId) => ({
            answerId: answerIdByQuestion.get(row.questionId)!,
            optionId,
          })),
        );
        if (selections.length > 0) {
          await tx.quizAnswerSelection.createMany({ data: selections });
        }
      },
      { timeout: 15_000, maxWait: 5_000 },
    );

    if (passed && attempt.quiz.lessonId && enrollment) {
      await db.lessonProgress.upsert({
        where: {
          enrollmentId_lessonId: {
            enrollmentId: enrollment.id,
            lessonId: attempt.quiz.lessonId,
          },
        },
        update: { status: "COMPLETED", completedAt: new Date() },
        create: {
          enrollmentId: enrollment.id,
          lessonId: attempt.quiz.lessonId,
          status: "COMPLETED",
          completedAt: new Date(),
        },
      });
      await refreshCourseProgress(enrollment.id);
    }

    return { score, maxPoints, passed, results };
  });

export const submitAssignment = authActionClient
  .inputSchema(submitAssignmentSchema)
  .action(async ({ parsedInput, ctx }) => {
    const enrollment = await requireActiveEnrollment(ctx.session.user.id, parsedInput.courseId);
    const assignment = await db.assignment.findUnique({
      where: { lessonId: parsedInput.lessonId },
      select: {
        id: true,
        maxPoints: true,
        dueOffsetDays: true,
        allowLate: true,
        allowResubmission: true,
        lesson: { select: { courseId: true } },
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
        `The deadline passed ${verdict.dueAt.toLocaleDateString("en-IN", { dateStyle: "medium" })} and late submissions are disabled.`,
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
        await db.assignmentSubmission.create({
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
    // learners hold a plain `MEMBER` row in the buying org (seat claim on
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
      await db.lessonProgress.upsert({
        where: {
          enrollmentId_lessonId: {
            enrollmentId: submission.enrollmentId,
            lessonId: submission.assignment.lessonId,
          },
        },
        update: { status: "COMPLETED", completedAt: new Date() },
        create: {
          enrollmentId: submission.enrollmentId,
          lessonId: submission.assignment.lessonId,
          status: "COMPLETED",
          completedAt: new Date(),
        },
      });
      await refreshCourseProgress(submission.enrollmentId);
    }

    await db.notification.create({
      data: {
        userId: submission.userId,
        category: "GRADING",
        title: parsedInput.requestResubmission
          ? "Changes requested on your assignment"
          : "Your assignment was graded",
        body: parsedInput.feedback?.slice(0, 200),
        actionUrl: `/learn/courses/${submission.assignment.lesson.courseId}`,
      },
    });
    return { ok: true, resubmission: parsedInput.requestResubmission };
  });
