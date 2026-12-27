import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { ATTEMPT_GRACE_MS, isAttemptExpired } from "@/lib/learning/attempt";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { completeLesson, refreshCourseProgress } from "@/lib/learning/progress";
import { drawQuizQuestions } from "@/lib/learning/quiz";
import {
  answerParts,
  gradeQuiz,
  storedAnswer,
  type GradableQuestion,
  type QuizAnswers,
} from "@/lib/learning/quiz-grading";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/**
 * An open attempt keeps its answers in `quiz_answers` (not yet marked) as the learner gives them.
 * Every write first updates the attempt row where `submittedAt` is null, which locks it: saves and
 * the grading of one attempt happen one after another, and nothing is written once it is graded.
 */

type Tx = Prisma.TransactionClient;

type AnswerRow = {
  questionId: string;
  textAnswer: string | null;
  optionIds: string[];
  isCorrect?: boolean;
  pointsAwarded?: number;
};

const TRANSACTION = { timeout: 15_000, maxWait: 5_000 };
const BATCH = 100;

async function loadAttempt(attemptId: string) {
  return db.quizAttempt.findUnique({
    where: { id: attemptId },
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
}

/** Replaces the stored answers to these questions, in a fixed number of statements. */
async function writeAnswers(tx: Tx, attemptId: string, rows: AnswerRow[]) {
  if (rows.length === 0) return;
  await tx.quizAnswer.deleteMany({
    where: { attemptId, questionId: { in: rows.map((r) => r.questionId) } },
  });
  const created = await tx.quizAnswer.createManyAndReturn({
    data: rows.map(({ questionId, textAnswer, isCorrect, pointsAwarded }) => ({
      attemptId,
      questionId,
      textAnswer,
      isCorrect,
      pointsAwarded,
    })),
    select: { id: true, questionId: true },
  });
  const idByQuestion = new Map(created.map((a) => [a.questionId, a.id]));
  const selections = rows.flatMap((row) =>
    row.optionIds.map((optionId) => ({ answerId: idByQuestion.get(row.questionId)!, optionId })),
  );
  if (selections.length > 0) await tx.quizAnswerSelection.createMany({ data: selections });
}

/** The answers saved on an attempt, in the shape the quiz runner and the grader use. */
export async function readSavedAnswers(
  client: Tx,
  attemptId: string,
  questions: GradableQuestion[],
): Promise<QuizAnswers> {
  const rows = await client.quizAnswer.findMany({
    where: { attemptId },
    select: { questionId: true, textAnswer: true, selections: { select: { optionId: true } } },
  });
  const byId = new Map(questions.map((q) => [q.id, q]));
  const answers: QuizAnswers = {};
  for (const row of rows) {
    const question = byId.get(row.questionId);
    if (!question) continue;
    const value = storedAnswer(question, {
      textAnswer: row.textAnswer,
      optionIds: row.selections.map((s) => s.optionId),
    });
    if (value !== undefined) answers[question.id] = value;
  }
  return answers;
}

/**
 * Saves answers to the learner's own open attempt. `closed` means it takes no more: it was graded,
 * or its time is up by the server's clock.
 */
export async function saveAttemptAnswers(attemptId: string, userId: string, answers: QuizAnswers) {
  const attempt = await loadAttempt(attemptId);
  if (!attempt || attempt.userId !== userId) return null;
  if (attempt.submittedAt || isAttemptExpired(attempt.dueAt)) return { closed: true as const };
  const rows = drawQuizQuestions(attempt.quiz.questions, attempt.seed, attempt.quiz.drawCount)
    .filter((q) => Object.hasOwn(answers, q.id))
    .map((q) => ({ questionId: q.id, ...answerParts(q, answers[q.id]) }));
  const saved = await db.$transaction(async (tx) => {
    const { count } = await tx.quizAttempt.updateMany({
      where: { id: attempt.id, userId, submittedAt: null },
      data: { updatedAt: new Date() },
    });
    if (count !== 1) return false;
    await writeAnswers(tx, attempt.id, rows);
    return true;
  }, TRANSACTION);
  if (!saved) return { closed: true as const };
  return { closed: false as const, msLeft: msLeft(attempt.dueAt) };
}

/** Time left by the server's clock; `null` for an untimed attempt. */
export function msLeft(dueAt: Date | null) {
  return dueAt ? dueAt.getTime() - Date.now() : null;
}

/**
 * Grades an open attempt once and closes it. It marks the saved answers, plus `latest` (what the
 * learner had not saved yet) unless the time is up. A pass completes the lesson only while the
 * enrolment grants access. Returns `null` when the attempt was already graded.
 */
export async function finalizeQuizAttempt(attemptId: string, latest: QuizAnswers = {}) {
  const attempt = await loadAttempt(attemptId);
  if (!attempt || attempt.submittedAt) return null;
  const { quiz } = attempt;
  const now = new Date();
  const expired = isAttemptExpired(attempt.dueAt, now);
  const drawn = drawQuizQuestions(quiz.questions, attempt.seed, quiz.drawCount);

  const outcome = await db.$transaction(async (tx) => {
    // Compare-and-swap: two submits, or a submit and the sweep, grade it once.
    const { count } = await tx.quizAttempt.updateMany({
      where: { id: attempt.id, submittedAt: null },
      data: { submittedAt: expired ? attempt.dueAt! : now, gradedAt: now },
    });
    if (count !== 1) return null;
    const answers = {
      ...(await readSavedAnswers(tx, attempt.id, drawn)),
      ...(expired ? {} : latest),
    };
    const { rows, ...graded } = gradeQuiz(drawn, answers, quiz.passBps);
    await writeAnswers(tx, attempt.id, rows);
    await tx.quizAttempt.update({
      where: { id: attempt.id },
      data: { scorePoints: graded.score, maxPoints: graded.maxPoints, passed: graded.passed },
    });

    let completedFor: string | null = null;
    if (graded.passed && quiz.lessonId && quiz.lesson && attempt.enrollmentId) {
      const enrollment = await tx.enrollment.findFirst({
        where: {
          id: attempt.enrollmentId,
          userId: attempt.userId,
          courseId: quiz.lesson.courseId,
          ...accessGrantingEnrollmentWhere(),
        },
        select: { id: true },
      });
      if (enrollment) {
        await completeLesson(tx, enrollment.id, quiz.lessonId);
        completedFor = enrollment.id;
      }
    }
    return { graded, completedFor };
  }, TRANSACTION);

  if (!outcome) return null;
  if (outcome.completedFor) await refreshCourseProgress(outcome.completedFor);
  return outcome.graded;
}

/**
 * Closes attempts whose time ran out and that nobody submitted. Called when the learner opens the
 * course or the quiz, and by daily maintenance for those who never come back.
 */
export async function finalizeExpiredQuizAttempts(
  where: Prisma.QuizAttemptWhereInput = {},
  now = new Date(),
  until: Until = Infinity,
) {
  const expired = await db.quizAttempt.findMany({
    where: {
      ...where,
      submittedAt: null,
      dueAt: { lt: new Date(now.getTime() - ATTEMPT_GRACE_MS) },
    },
    orderBy: { dueAt: "asc" },
    take: BATCH,
    select: { id: true },
  });
  const failures = createRunReporter("quiz-attempts");
  let closed = 0;
  let failed = 0;
  for (const { id } of expired) {
    if (timeIsUp(until)) break;
    try {
      if (await finalizeQuizAttempt(id)) closed += 1;
    } catch (err) {
      failed += 1;
      failures.add("expired-attempt-failed", err, { quizAttemptId: id });
    }
  }
  failures.flush();
  return { quizAttemptsClosed: closed, quizAttemptsFailed: failed };
}
