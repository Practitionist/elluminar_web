/**
 * Quiz grading (pure, unit-testable). A choice answer is one or more indexes into the question's
 * position-ordered options; a short answer is text.
 */

import type { QuestionType } from "@/generated/prisma/client";

export type QuizAnswerValue = number | number[] | string;
export type QuizAnswers = Record<string, QuizAnswerValue>;

export type GradableQuestion = {
  id: string;
  type: QuestionType;
  points: number;
  correctText: string | null;
  options: ReadonlyArray<{ id: string; isCorrect: boolean }>;
};

/** What an answer stores: its text, or the ids of the options it picks. */
export function answerParts(question: GradableQuestion, given: QuizAnswerValue | undefined) {
  const indexes = [
    ...new Set(typeof given === "number" ? [given] : Array.isArray(given) ? given : []),
  ].filter((i) => Number.isInteger(i) && i >= 0 && i < question.options.length);
  return {
    textAnswer: typeof given === "string" ? given : null,
    indexes,
    optionIds: indexes.map((i) => question.options[i]!.id),
  };
}

/** The answer a stored row stands for, or `undefined` when it holds none. */
export function storedAnswer(
  question: GradableQuestion,
  row: { textAnswer: string | null; optionIds: string[] },
): QuizAnswerValue | undefined {
  if (row.textAnswer !== null) return row.textAnswer;
  const indexes = question.options.flatMap((o, i) => (row.optionIds.includes(o.id) ? [i] : []));
  if (question.type === "MULTI_CHOICE") return indexes;
  return indexes[0];
}

export function gradeQuiz(questions: GradableQuestion[], answers: QuizAnswers, passBps: number) {
  let score = 0;
  let maxPoints = 0;
  const results: Record<string, boolean> = {};
  const rows = questions.map((q) => {
    maxPoints += q.points;
    const given = answers[q.id];
    const { textAnswer, indexes, optionIds } = answerParts(q, given);
    const correct = q.options.flatMap((o, i) => (o.isCorrect ? [i] : []));
    let ok = false;
    if (q.type === "SINGLE_CHOICE" || q.type === "TRUE_FALSE") {
      ok =
        typeof given === "number" &&
        indexes.length === 1 &&
        correct.length === 1 &&
        indexes[0] === correct[0];
    } else if (q.type === "MULTI_CHOICE") {
      ok =
        Array.isArray(given) &&
        correct.length > 0 &&
        [...indexes].sort((a, b) => a - b).join(",") === correct.join(",");
    } else if (q.type === "SHORT_TEXT") {
      ok =
        typeof given === "string" &&
        given.trim().toLowerCase() === (q.correctText ?? "").trim().toLowerCase();
    }
    if (ok) score += q.points;
    results[q.id] = ok;
    return {
      questionId: q.id,
      textAnswer,
      optionIds,
      isCorrect: ok,
      pointsAwarded: ok ? q.points : 0,
    };
  });
  const passed = maxPoints > 0 && score * 10000 >= passBps * maxPoints;
  return { score, maxPoints, passed, results, rows };
}
