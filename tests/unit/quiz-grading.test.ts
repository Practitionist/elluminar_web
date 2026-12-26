import { describe, expect, it } from "vitest";

import {
  answerParts,
  gradeQuiz,
  storedAnswer,
  type GradableQuestion,
} from "@/lib/learning/quiz-grading";

const options = [
  { id: "a", isCorrect: true },
  { id: "b", isCorrect: false },
  { id: "c", isCorrect: true },
];
const multi: GradableQuestion = {
  id: "m",
  type: "MULTI_CHOICE",
  points: 2,
  correctText: null,
  options,
};
const single: GradableQuestion = {
  id: "s",
  type: "SINGLE_CHOICE",
  points: 1,
  correctText: null,
  options: [options[0]!, options[1]!],
};
const short: GradableQuestion = {
  id: "t",
  type: "SHORT_TEXT",
  points: 1,
  correctText: "Delhi",
  options: [],
};

describe("gradeQuiz", () => {
  it("marks each type and applies the pass mark", () => {
    const graded = gradeQuiz([multi, single, short], { m: [2, 0], s: 1, t: " delhi " }, 7500);
    expect(graded).toMatchObject({ score: 3, maxPoints: 4, passed: true });
    expect(graded.results).toEqual({ m: true, s: false, t: true });
  });

  it("compares choices by number when a question has more than ten options", () => {
    const many: GradableQuestion = {
      ...multi,
      options: Array.from({ length: 12 }, (_, i) => ({ id: `o${i}`, isCorrect: i === 2 || i === 10 })),
    };
    expect(gradeQuiz([many], { m: [10, 2] }, 0).results).toEqual({ m: true });
  });

  it("gives an unanswered question nothing, and never passes an empty draw", () => {
    expect(gradeQuiz([single], {}, 0).score).toBe(0);
    expect(gradeQuiz([], {}, 0).passed).toBe(false);
  });
});

describe("saved answers", () => {
  it("reads back what was stored, for every type", () => {
    for (const [question, value] of [
      [multi, [0, 2]],
      [single, 1],
      [short, "Delhi"],
    ] as const) {
      const parts = answerParts(question, value as number | number[] | string);
      expect(storedAnswer(question, parts)).toEqual(value);
    }
  });

  it("drops an index that no option has", () => {
    expect(answerParts(single, 7).optionIds).toEqual([]);
    expect(storedAnswer(single, { textAnswer: null, optionIds: [] })).toBeUndefined();
  });
});
