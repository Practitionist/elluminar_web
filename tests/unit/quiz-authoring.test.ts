import { describe, expect, it } from "vitest";

import { lessonBodyForType } from "@/lib/learning/lesson-fields";
import { answerKeyChanged, correctIndexesProblem } from "@/lib/learning/quiz-authoring";
import { upsertLessonSchema } from "@/lib/validation/course";

describe("correctIndexesProblem", () => {
  it("accepts exactly one in-range index for single-answer types", () => {
    expect(correctIndexesProblem("SINGLE_CHOICE", 4, [2])).toBeNull();
    expect(correctIndexesProblem("TRUE_FALSE", 2, [0])).toBeNull();
  });

  it("rejects several or no correct options for single-answer types", () => {
    expect(correctIndexesProblem("SINGLE_CHOICE", 4, [0, 1])).toMatch(/exactly one/);
    expect(correctIndexesProblem("TRUE_FALSE", 2, [0, 1])).toMatch(/exactly one/);
    expect(correctIndexesProblem("SINGLE_CHOICE", 4, [])).toMatch(/exactly one/);
  });

  it("treats a repeated index as one", () => {
    expect(correctIndexesProblem("SINGLE_CHOICE", 3, [1, 1])).toBeNull();
  });

  it("rejects out-of-range indexes", () => {
    expect(correctIndexesProblem("SINGLE_CHOICE", 2, [2])).toMatch(/doesn't exist/);
    expect(correctIndexesProblem("MULTI_CHOICE", 3, [0, 5])).toMatch(/doesn't exist/);
    expect(correctIndexesProblem("MULTI_CHOICE", 3, [-1])).toMatch(/doesn't exist/);
  });

  it("needs at least one correct option for multi-choice", () => {
    expect(correctIndexesProblem("MULTI_CHOICE", 3, [])).toMatch(/at least one/);
    expect(correctIndexesProblem("MULTI_CHOICE", 3, [0, 2])).toBeNull();
  });

  it("needs two options for choice questions and ignores text questions", () => {
    expect(correctIndexesProblem("SINGLE_CHOICE", 1, [0])).toMatch(/at least 2/);
    expect(correctIndexesProblem("SHORT_TEXT", 0, [])).toBeNull();
  });
});

describe("answerKeyChanged", () => {
  const key = {
    type: "SINGLE_CHOICE" as const,
    correctText: null,
    options: [
      { position: 0, label: "A", isCorrect: false },
      { position: 1, label: "B", isCorrect: true },
    ],
  };

  it("is false for the same key, whatever the row order", () => {
    expect(answerKeyChanged(key, { ...key, options: [...key.options].reverse() })).toBe(false);
  });

  it("detects relabelled, re-keyed, added or removed options", () => {
    const relabel = key.options.map((o) => (o.position === 0 ? { ...o, label: "A2" } : o));
    const rekey = key.options.map((o) => ({ ...o, isCorrect: !o.isCorrect }));
    expect(answerKeyChanged(key, { ...key, options: relabel })).toBe(true);
    expect(answerKeyChanged(key, { ...key, options: rekey })).toBe(true);
    expect(
      answerKeyChanged(key, {
        ...key,
        options: [...key.options, { position: 2, label: "C", isCorrect: false }],
      }),
    ).toBe(true);
    expect(answerKeyChanged(key, { ...key, options: key.options.slice(0, 1) })).toBe(true);
  });

  it("detects a type or expected-text change", () => {
    expect(answerKeyChanged(key, { ...key, type: "MULTI_CHOICE" })).toBe(true);
    const text = { type: "SHORT_TEXT" as const, correctText: "paris", options: [] };
    expect(answerKeyChanged(text, { ...text, correctText: "Paris " })).toBe(true);
    expect(answerKeyChanged({ ...text, correctText: null }, { ...text, correctText: "" })).toBe(
      false,
    );
  });
});

describe("EMBED lessons", () => {
  const base = {
    tenantSlug: "acme",
    courseId: "0190a5b1-7c2e-7a3b-9c4d-5e6f7a8b9c0d",
    sectionId: "0190a5b1-7c2e-7a3b-9c4d-5e6f7a8b9c0e",
    title: "Demo",
  };

  it("accepts an https URL with a real host", () => {
    const parsed = upsertLessonSchema.safeParse({
      ...base,
      type: "EMBED",
      body: "https://www.youtube.com/embed/abc",
    });
    expect(parsed.success).toBe(true);
  });

  it.each([undefined, "", "http://example.com", "javascript:alert(1)", "/relative", "https:/x"])(
    "rejects body %j",
    (body) => {
      expect(upsertLessonSchema.safeParse({ ...base, type: "EMBED", body }).success).toBe(false);
    },
  );

  it("doesn't constrain article text", () => {
    expect(
      upsertLessonSchema.safeParse({ ...base, type: "ARTICLE", body: "just text" }).success,
    ).toBe(true);
  });

  it("keeps body only for the types that render it", () => {
    expect(lessonBodyForType("EMBED", "https://a.example")).toBe("https://a.example");
    expect(lessonBodyForType("ARTICLE", "text")).toBe("text");
    expect(lessonBodyForType("ARTICLE", "")).toBeNull();
    expect(lessonBodyForType("ARTICLE", undefined)).toBeUndefined();
    expect(lessonBodyForType("VIDEO", "stale article")).toBeNull();
    expect(lessonBodyForType("QUIZ", undefined)).toBeNull();
  });
});
