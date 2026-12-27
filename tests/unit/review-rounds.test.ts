import { describe, expect, it } from "vitest";

import {
  attemptsAllowed,
  isStepDone,
  readyForFinalMarking,
  reviewPlan,
  stepsOutOfReviews,
  stepsToMark,
  type RunStep,
} from "@/lib/learning/review-rounds";

const step = (
  id: string,
  isReviewCheckpoint: boolean,
  status?: "SUBMITTED" | "IN_REVIEW" | "APPROVED" | "CHANGES_REQUESTED",
): RunStep => ({
  id,
  title: id,
  isReviewCheckpoint,
  latest: status ? { id: `${id}-1`, status } : null,
});
const checkpoint = (
  stepId: string,
  status: "PENDING" | "COMPLETED" | "CANCELLED" = "COMPLETED",
) => ({
  kind: "MENTOR_CHECKPOINT" as const,
  status,
  stepSubmission: { projectStepId: stepId },
});
const final = {
  kind: "MENTOR_FINAL" as const,
  status: "COMPLETED" as const,
  stepSubmission: null,
};

const plan = (over: Partial<Parameters<typeof reviewPlan>[0]> = {}) =>
  reviewPlan({
    includedReviews: 2,
    extraReviews: 0,
    projectReviews: [],
    steps: [step("a", true), step("own", false)],
    ...over,
  });

describe("reviewPlan", () => {
  it("spends one of two on the step and keeps the other for the final marking", () => {
    expect(plan()).toMatchObject({ allowed: 2, used: 0, left: 2, leftForSteps: 1 });
    expect(plan().canReview("a")).toBe(true);
    const after = plan({ projectReviews: [checkpoint("a")] });
    expect(after).toMatchObject({ used: 1, left: 1, leftForSteps: 0 });
    expect(after.canReview("a")).toBe(false);
  });

  it("never reviews a self-check or a step the run does not have", () => {
    expect(plan().canReview("own")).toBe(false);
    expect(plan().canReview("other")).toBe(false);
  });

  it("counts a waiting review, not a cancelled one, and leaves the defense and AI passes out", () => {
    expect(plan({ projectReviews: [checkpoint("a", "PENDING")] }).used).toBe(1);
    expect(plan({ projectReviews: [checkpoint("a", "CANCELLED")] }).used).toBe(0);
    const apart = [
      { ...final, kind: "DEFENSE" as const },
      { ...final, kind: "AI_FIRST_PASS" as const },
    ];
    expect(plan({ projectReviews: apart }).used).toBe(0);
  });

  it("keeps the first review of every step: a second look only takes a spare one", () => {
    const steps = [step("a", true), step("b", true)];
    const once = { steps, projectReviews: [checkpoint("a")] };
    const exact = plan({ ...once, includedReviews: 3 });
    expect([exact.canReview("a"), exact.canReview("b")]).toEqual([false, true]);
    const spare = plan({ ...once, includedReviews: 4 });
    expect([spare.canReview("a"), spare.canReview("b")]).toEqual([true, true]);
  });

  it("a review staff allow goes to a step before the verdict, and to the marking after a FAIL", () => {
    const before = plan({ extraReviews: 1, projectReviews: [checkpoint("a")] });
    expect([before.canReview("a"), before.left]).toEqual([true, 2]);
    const failed = plan({ extraReviews: 1, projectReviews: [checkpoint("a"), final] });
    expect([failed.canReview("a"), failed.left]).toEqual([false, 1]);
  });

  it("always has one left for the final marking, whatever is handed in and in any order", () => {
    for (let included = 2; included <= 10; included++) {
      for (const order of [["a", "b"], ["b", "a"], ["a", "a", "b"], ["b"]]) {
        const steps = [step("a", true), step("b", true), step("own", false)];
        const projectReviews: ReturnType<typeof checkpoint>[] = [];
        for (let i = 0; i < 30; i++) {
          const next = order[i % order.length]!;
          if (plan({ includedReviews: included, steps, projectReviews }).canReview(next)) {
            projectReviews.push(checkpoint(next));
          }
        }
        expect(plan({ includedReviews: included, steps, projectReviews }).left).toBeGreaterThan(0);
        expect(projectReviews.length).toBeLessThan(included);
      }
    }
  });
});

describe("the steps of a run", () => {
  it("every review staff allow gives more attempts too", () => {
    expect([0, 1, 2].map((extraReviews) => attemptsAllowed({ extraReviews }))).toEqual([
      20, 40, 60,
    ]);
  });

  it("a step is done once approved, ticked off or handed in for the final marking", () => {
    expect(isStepDone(step("a", true))).toBe(false);
    expect(isStepDone(step("a", true, "IN_REVIEW"))).toBe(false);
    expect(isStepDone(step("a", true, "CHANGES_REQUESTED"))).toBe(false);
    expect(isStepDone(step("a", true, "SUBMITTED"))).toBe(true);
    expect(isStepDone(step("a", true, "APPROVED"))).toBe(true);
  });

  it("the final marking waits for the steps a mentor reviews, and never for a self-check", () => {
    const own = step("own", false);
    expect(readyForFinalMarking([step("a", true, "APPROVED"), own])).toBe(true);
    expect(readyForFinalMarking([step("a", true, "SUBMITTED"), step("b", true), own])).toBe(false);
    const ticked = step("own", false, "SUBMITTED");
    for (const status of [undefined, "IN_REVIEW", "CHANGES_REQUESTED"] as const) {
      expect(readyForFinalMarking([step("a", true, status), ticked])).toBe(false);
    }
    expect(stepsToMark([step("a", true), own]).map((s) => s.id)).toEqual(["a"]);
    // Nothing would be left to wait for, so a project with no reviewed step is ready once all is ticked off.
    expect(readyForFinalMarking([own])).toBe(false);
    expect(readyForFinalMarking([ticked])).toBe(true);
    expect(readyForFinalMarking([])).toBe(false);
  });

  it("staff can add a review only where one is missing", () => {
    const out = (status: "APPROVED" | "SUBMITTED" | "CHANGES_REQUESTED", used = true) => {
      const steps = [step("a", true, status), step("own", false, "SUBMITTED")];
      const projectReviews = used ? [checkpoint("a")] : [];
      return stepsOutOfReviews(steps, plan({ steps, projectReviews })).map((s) => s.id);
    };
    expect(out("CHANGES_REQUESTED")).toEqual(["a"]);
    expect(out("SUBMITTED")).toEqual(["a"]);
    expect(out("APPROVED")).toEqual([]);
    expect(out("CHANGES_REQUESTED", false)).toEqual([]);
  });
});
