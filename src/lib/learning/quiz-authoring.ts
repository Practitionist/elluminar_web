/**
 * Pure authoring rules for quiz questions, kept free of db imports so they are
 * unit-testable (same shape as `lesson-fields.ts`). Grading in
 * `gradeQuiz` (`src/lib/learning/quiz-grading.ts`) is the other half of these
 * rules: a key it can never match is a question nobody can get right.
 */

import type { QuestionType } from "@/generated/prisma/client";

/**
 * Why a choice question's answer key is unusable, or `null` when it is fine.
 * Single-answer types need exactly one correct option, multi-choice at least
 * one, and every index must point at an option that exists.
 */
export function correctIndexesProblem(
  type: QuestionType,
  optionCount: number,
  correctIndexes: readonly number[],
): string | null {
  if (type === "SHORT_TEXT" || type === "CODE_OUTPUT") return null;
  if (optionCount < 2) return "Choice questions need at least 2 options.";
  const unique = new Set(correctIndexes);
  if ([...unique].some((i) => !Number.isInteger(i) || i < 0 || i >= optionCount)) {
    return "A correct answer points at an option that doesn't exist.";
  }
  if (type === "MULTI_CHOICE") {
    return unique.size === 0 ? "Mark at least one correct option." : null;
  }
  return unique.size === 1 ? null : "Mark exactly one correct option.";
}

export type AnswerKey = {
  type: QuestionType;
  correctText: string | null;
  options: ReadonlyArray<{ position: number; label: string; isCorrect: boolean }>;
};

/**
 * True when `next` would change what a recorded answer means: the type, the
 * expected text, or any option's position, label or correctness. Selections
 * point at option rows by id, so once a question has answers its key is frozen.
 */
export function answerKeyChanged(current: AnswerKey, next: AnswerKey): boolean {
  if (current.type !== next.type) return true;
  if ((current.correctText ?? "") !== (next.correctText ?? "")) return true;
  if (current.options.length !== next.options.length) return true;
  const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;
  const a = [...current.options].sort(byPosition);
  const b = [...next.options].sort(byPosition);
  return a.some(
    (o, i) =>
      o.position !== b[i]!.position || o.label !== b[i]!.label || o.isCorrect !== b[i]!.isCorrect,
  );
}
