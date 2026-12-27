import { describe, expect, it } from "vitest";

import type { CallOutcome, ReviewDecision } from "@/generated/prisma/enums";
import { type DefenseCall, defensePlan, defenseUsedUp, markingWaitsReason } from "@/lib/learning/defense";
import { reportBlocker } from "@/lib/learning/defense-call";

const capstone = { tier: "CAPSTONE" as const, defenseRequired: true };
type Step = CallOutcome | null | Extract<ReviewDecision, "PASS" | "FAIL">;

/** A run's defenses in order. PASS and FAIL: held and decided so. */
function plan(steps: Step[], opts: { extraDefenses?: number; project?: Parameters<typeof defensePlan>[0]["project"]; mentorLeft?: boolean } = {}) {
  const decided = steps.map((step, i) => ({ step, i })).filter(({ step }) => step === "PASS" || step === "FAIL");
  const last = decided.at(-1)?.i;
  const liveSessions = steps.map((step, i): DefenseCall => {
    const decision = step === "PASS" || step === "FAIL" ? step : null;
    return {
      id: `call-${i}`,
      replacesSessionId: i === 0 ? null : `call-${i - 1}`,
      scheduledStartAt: new Date(Date.UTC(2027, 2, 3 + i, 5)),
      updatedAt: new Date(0),
      mentorAssignmentId: "assignment",
      mentorAssignment: { unassignedAt: opts.mentorLeft ? new Date(0) : null },
      joinUrl: null,
      outcome: decision ? "HELD" : (step as CallOutcome | null),
      projectReviews: decision
        ? [{ id: `review-${i}`, decision, supersededBy: i === last ? null : { id: "later" } }]
        : [],
    };
  });
  return defensePlan({ extraDefenses: opts.extraDefenses ?? 0, project: opts.project ?? capstone, liveSessions });
}

describe("how many live defenses a project has", () => {
  it("is none for a Sprint, and one with a repeat after a FAIL for the others", () => {
    expect(plan([], { project: { tier: "SPRINT", defenseRequired: false } })).toMatchObject({ needed: false, left: false });
    expect(plan([])).toMatchObject({ needed: true, left: true, passed: false, used: 0 });
    expect(plan(["FAIL"])).toMatchObject({ left: true, used: 1, verdict: { decision: "FAIL" } });
    expect(plan(["FAIL", "FAIL"])).toMatchObject({ left: false, used: 2 });
    expect(plan(["FAIL", "PASS"])).toMatchObject({ left: false, passed: true });
  });

  it("does not count what the mentor missed, moved or what was called off", () => {
    expect(plan(["MENTOR_ABSENT", "MENTOR_ABSENT", "MOVED", "CANCELLED"])).toMatchObject({ left: true, used: 0 });
  });

  it("gives a student who did not come one free new call, and after that none", () => {
    expect(plan(["STUDENT_ABSENT"]).left).toBe(true);
    expect(plan(["STUDENT_ABSENT", "FAIL"]).left).toBe(true);
    expect(plan(["STUDENT_ABSENT", "FAIL", "FAIL"]).left).toBe(false);
    expect(plan(["STUDENT_ABSENT", "STUDENT_ABSENT"]).left).toBe(false);
  });

  it("with one that staff allow, never pays for more than the two of the price and that one", () => {
    const more = { extraDefenses: 1 };
    expect(plan(["FAIL", "FAIL"], more).left).toBe(true);
    expect(plan(["FAIL", "FAIL", "FAIL"], more).left).toBe(false);
    // It took the place of the call missed.
    expect(plan(["STUDENT_ABSENT", "STUDENT_ABSENT"], more).left).toBe(true);
    expect(plan(["STUDENT_ABSENT", "STUDENT_ABSENT", "FAIL"], more).left).toBe(true);
    expect(plan(["STUDENT_ABSENT", "STUDENT_ABSENT", "FAIL", "FAIL"], more).left).toBe(false);
  });

  it("waits for the mentor who held one, not for one who left", () => {
    expect(plan(["HELD"]).undecided).toMatchObject({ id: "call-0" });
    expect(plan(["HELD"], { mentorLeft: true })).toMatchObject({ undecided: null, left: true });
  });
});

describe("the final marking", () => {
  it("needs a passed defense for a PASS", () => {
    expect(markingWaitsReason(plan([]), "PASS", true)).toContain("live defense");
    expect(markingWaitsReason(plan(["FAIL", "FAIL"]), "PASS", true)).toContain("live defense");
    expect(markingWaitsReason(plan(["PASS"]), "PASS", true)).toBeNull();
  });

  it("is no FAIL while someone who did their part has a defense to come", () => {
    expect(markingWaitsReason(plan([]), "FAIL", true)).toContain("get their live defense");
    expect(markingWaitsReason(plan(["FAIL"]), "FAIL", true)).toContain("get their live defense");
    expect(markingWaitsReason(plan(["FAIL", "FAIL"]), "FAIL", true)).toBeNull();
    // The work was never finished.
    expect(markingWaitsReason(plan([]), "FAIL", false)).toBeNull();
    expect(markingWaitsReason(plan([null]), "FAIL", false)).toContain("planned");
  });

  it("asks for another defense only when none is left and none was passed", () => {
    expect(defenseUsedUp(plan(["FAIL", "FAIL"]))).toBe(true);
    expect(defenseUsedUp(plan(["FAIL"]))).toBe(false);
    expect(defenseUsedUp(plan(["PASS"]))).toBe(false);
  });
});

it("a report that someone did not come waits 15 minutes", () => {
  const call = { scheduledStartAt: new Date("2027-03-03T05:30:00Z") };
  const at = (minutes: number) => new Date(call.scheduledStartAt.getTime() + minutes * 60_000);
  expect(reportBlocker(call, "HELD", at(-1))).toContain("time has come");
  expect(reportBlocker(call, "HELD", at(0))).toBeNull();
  expect(reportBlocker(call, "MENTOR_ABSENT", at(14))).toContain("Wait 15 minutes");
  expect(reportBlocker(call, "STUDENT_ABSENT", at(15))).toBeNull();
});
