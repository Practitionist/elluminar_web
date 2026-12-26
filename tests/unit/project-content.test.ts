import { describe, expect, it } from "vitest";

import { projectGaps } from "@/lib/learning/project-content";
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
  const ids = { tenantSlug: "school", projectId: "0197a3f0-0000-7000-8000-000000000001" };

  it("the number of reviews has a minimum of 2 and a maximum of 10", () => {
    const save = (includedReviews: number) =>
      saveProjectStepsSchema.safeParse({ ...ids, stepsVersion: 1, includedReviews, steps: [] })
        .success;
    expect([1, 2, 10, 11, 2.5].map(save)).toEqual([false, true, true, false, false]);
  });

  it("a criterion counts for something, up to 100%", () => {
    const save = (weightBps: number) =>
      saveMarkingGuideSchema.safeParse({
        ...ids,
        rubricId: ids.projectId,
        criteria: [{ name: "Works", description: "", weightBps, levels: [] }],
      }).success;
    expect([0, 1, 10_000, 10_001].map(save)).toEqual([false, true, true, false]);
  });
});
