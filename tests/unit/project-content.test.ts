import { describe, expect, it } from "vitest";

import { projectGaps, versionChanges } from "@/lib/learning/project-content";
import { versionToPrice } from "@/lib/learning/project-versions";
import { saveMarkingGuideSchema, saveProjectStepsSchema } from "@/lib/validation/project";

const steps = (reviewed: number, own = 1) => [
  ...Array.from({ length: reviewed }, () => ({ isReviewCheckpoint: true })),
  ...Array.from({ length: own }, () => ({ isReviewCheckpoint: false })),
];
const weights = (...bps: number[]) => bps.map((weightBps) => ({ weightBps }));
const complete = { includedReviews: 2, steps: steps(1), criteria: weights(6000, 4000) };

describe("what a project needs before approval", () => {
  it("nothing when it has a reviewed step and the weights add up", () => {
    expect(projectGaps(complete)).toEqual([]);
    expect(projectGaps({ ...complete, criteria: weights(3333, 3333, 3334) })).toEqual([]);
  });

  it.each([
    [weights(5000, 4000), /add up to 90%.*exactly 100%, so add 10%/],
    [weights(6000, 4050), /add up to 100\.5%.*so take away 0\.5%/],
    [weights(), /at least one criterion/],
  ])("says what is wrong with the weights", (criteria, message) => {
    expect(projectGaps({ ...complete, criteria })).toEqual([expect.stringMatching(message)]);
  });

  it("needs at least one step for a mentor, and no more than the reviews can cover", () => {
    expect(projectGaps({ ...complete, steps: [] })).toEqual(["Add at least one step."]);
    expect(projectGaps({ ...complete, steps: steps(0) })[0]).toContain("for a mentor to review");
    expect(projectGaps({ ...complete, steps: steps(2) })[0]).toMatch(/chose 2 .* leave 1 for/);
    expect(projectGaps({ ...complete, includedReviews: 3, steps: steps(2) })).toEqual([]);
  });

  it("lists every gap at once", () => {
    expect(projectGaps({ includedReviews: 2, steps: [], criteria: [] })).toHaveLength(2);
  });
});

describe("what can be saved", () => {
  const id = "0197a3f0-0000-7000-8000-000000000001";
  const ids = { tenantSlug: "school", projectId: id, seen: { versionId: id, updatedAt: new Date() } };

  it("the number of reviews has a minimum of 2 and a maximum of 10", () => {
    const save = (includedReviews: number) =>
      saveProjectStepsSchema.safeParse({ ...ids, includedReviews, steps: [] })
        .success;
    expect([1, 2, 10, 11, 2.5].map(save)).toEqual([false, true, true, false, false]);
  });

  it("a criterion counts for something, up to 100%", () => {
    const save = (weightBps: number) =>
      saveMarkingGuideSchema.safeParse({
        ...ids,
        criteria: [{ name: "Works", description: "", weightBps, levels: [] }],
      }).success;
    expect([0, 1, 10_000, 10_001].map(save)).toEqual([false, true, true, false]);
  });
});

describe("what a new version changes", () => {
  const one = { title: "Build", description: "", deliverables: ["repo"], expectedWeek: 1, isReviewCheckpoint: true };
  const criterion = { name: "Works", description: null, weightBps: 10_000, levels: [] };
  const before = { brief: "A", includedReviews: 2, steps: [one], rubric: { criteria: [criterion] } };

  it("is said in words, and nothing is said about what stayed the same", () => {
    expect(versionChanges(before, structuredClone(before))).toEqual([]);
    expect(
      versionChanges(before, {
        brief: "B",
        includedReviews: 3,
        steps: [{ ...one, description: "More" }, { ...one, title: "Test" }],
        rubric: { criteria: [{ ...criterion, weightBps: 9_000 }] },
      }),
    ).toEqual([
      "Mentor reviews: 3 instead of 2",
      "The brief",
      "1 step added: Test",
      "1 step changed: Build",
      "The marking guide",
    ]);
  });

  it("names a step that went, and a new order", () => {
    const two = { ...before, steps: [one, { ...one, title: "Test" }] };
    expect(versionChanges(two, before)).toEqual(["1 step removed: Test"]);
    expect(versionChanges(two, { ...two, steps: [...two.steps].reverse() })).toEqual([
      "2 steps in another place: Test, Build",
    ]);
  });

  it("counts steps with the same title, and does not call the others moved", () => {
    const twice = { ...before, steps: [one, one] };
    expect(versionChanges(before, twice)).toEqual(["1 step added: Build"]);
    expect(versionChanges(twice, before)).toEqual(["1 step removed: Build"]);
    const first = { ...before, steps: [{ ...one, title: "Plan" }, one] };
    expect(versionChanges(before, first)).toEqual(["1 step added: Plan"]);
    expect(versionChanges(twice, { ...before, steps: [one, { ...one, description: "More" }] })).toEqual([
      "1 step changed: Build",
    ]);
  });
});

describe("the version a price has to cover", () => {
  const version = (includedReviews: number, submittedAt: Date | null = null) => ({
    includedReviews,
    submittedAt,
  });
  const reviews = (
    status: "DRAFT" | "PUBLISHED",
    onSale: number | null,
    newest: ReturnType<typeof version>,
  ) =>
    versionToPrice({
      status,
      publishedVersion: onSale === null ? null : version(onSale),
      versions: [newest],
    }).includedReviews;

  it("is the one on sale, unless one that waits for staff includes more reviews", () => {
    expect(reviews("PUBLISHED", 2, version(5))).toBe(2);
    expect(reviews("PUBLISHED", 2, version(5, new Date()))).toBe(5);
    expect(reviews("PUBLISHED", 4, version(2, new Date()))).toBe(4);
  });

  it("is the newest while none is on sale", () => {
    expect(reviews("DRAFT", null, version(5))).toBe(5);
    expect(reviews("DRAFT", 2, version(5))).toBe(5);
  });
});
