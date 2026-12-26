import { describe, expect, it } from "vitest";

import {
  dueDateShift,
  earlierCorrection,
  kickoffMoveBlocker,
  newCallData,
  newKickoffBlocker,
  refundHeldKickoff,
} from "@/lib/learning/kickoff";
import type { RunState } from "@/lib/learning/project-runs";

const NOW = new Date("2027-01-10T00:00:00Z");
const at = (day: string) => new Date(`2027-01-${day}T00:00:00Z`);

describe("newKickoffBlocker", () => {
  it("only lets a kickoff move later than the learner was told", () => {
    expect(newKickoffBlocker(at("20"), at("15"), NOW)).toBeNull();
    expect(newKickoffBlocker(at("15"), at("15"), NOW)).toBeNull();
    expect(newKickoffBlocker(at("14"), at("15"), NOW)).toContain("only move later");
  });

  it("needs a future time, also when an old one has passed", () => {
    expect(newKickoffBlocker(at("09"), at("08"), NOW)).toContain("future");
    expect(newKickoffBlocker(at("11"), at("08"), NOW)).toBeNull();
    expect(newKickoffBlocker(at("11"), null, NOW)).toBeNull();
  });
});

/** A run whose kickoff was on the 5th; it is the 10th. */
const run = (over: Partial<RunState> = {}): RunState => ({
  status: "IN_PROGRESS",
  mentorKickoffAt: at("05"),
  kickoffOutcome: null,
  mentorMissedKickoffAt: null,
  studentMissedKickoffAt: null,
  startedAt: at("01"),
  mentorAssignments: [{ role: "PRIMARY", unassignedAt: null }],
  ...over,
});

describe("another time for a kickoff", () => {
  const staff = { isStaff: true };
  const mentor = { isStaff: false };

  it("before its time or without one, yes; after it only for a missed one", () => {
    expect(kickoffMoveBlocker(run({ mentorKickoffAt: at("20") }), mentor, NOW)).toBeNull();
    expect(kickoffMoveBlocker(run({ mentorKickoffAt: null }), mentor, NOW)).toBeNull();
    expect(kickoffMoveBlocker(run(), staff, NOW)).toContain("Report what happened first");
    expect(kickoffMoveBlocker(run({ kickoffOutcome: "HELD" }), staff, NOW)).toContain("was held");
    expect(kickoffMoveBlocker(run({ kickoffOutcome: "MENTOR_ABSENT" }), mentor, NOW)).toBeNull();
    const nobody = run({
      kickoffOutcome: "MENTOR_ABSENT",
      mentorAssignments: [{ role: "PRIMARY", unassignedAt: at("06") }],
    });
    expect(kickoffMoveBlocker(nobody, staff, NOW)).toContain("no mentor");
  });

  it("is free once for a student who missed it; a second only from staff, while the mentor owes one", () => {
    const absent = { kickoffOutcome: "STUDENT_ABSENT" as const };
    expect(kickoffMoveBlocker(run(absent), mentor, NOW)).toBeNull();
    const used = run({ ...absent, studentMissedKickoffAt: at("02") });
    expect(kickoffMoveBlocker(used, mentor, NOW)).toContain("already had");
    expect(kickoffMoveBlocker(used, staff, NOW)).toContain("already had");
    const owed = { ...used, mentorMissedKickoffAt: at("01") };
    expect(kickoffMoveBlocker(owed, mentor, NOW)).toContain("already had");
    expect(kickoffMoveBlocker(owed, staff, NOW)).toBeNull();
  });

  it("keeps the first missed time and clears the report", () => {
    expect(newCallData(run())).toEqual({ kickoffOutcome: null });
    expect(newCallData(run({ kickoffOutcome: "MENTOR_ABSENT" }))).toEqual({
      kickoffOutcome: null,
      mentorMissedKickoffAt: at("05"),
    });
    const second = run({ kickoffOutcome: "MENTOR_ABSENT", mentorMissedKickoffAt: at("02") });
    expect(newCallData(second)).toMatchObject({ mentorMissedKickoffAt: at("02") });
    expect(newCallData(run({ kickoffOutcome: "STUDENT_ABSENT" }))).toEqual({
      kickoffOutcome: null,
      studentMissedKickoffAt: at("05"),
    });
  });

  it("gives the days lost to a mentor back, and moves nothing for an absent student", () => {
    const shift = (over: Partial<RunState>, promised = at("05")) =>
      dueDateShift(run(over), at("15"), promised, NOW);
    expect(shift({ kickoffOutcome: "MENTOR_ABSENT" })).toEqual({ vacancyDays: 10, newKickoffAt: null });
    // Moved again before it was held: only the days since the last time given.
    const moved = { mentorMissedKickoffAt: at("05"), mentorKickoffAt: at("12") };
    expect(shift(moved, at("12"))).toEqual({ vacancyDays: 3, newKickoffAt: null });
    const nothing = { vacancyDays: 0, newKickoffAt: null };
    expect(shift({ kickoffOutcome: "STUDENT_ABSENT" })).toEqual(nothing);
    expect(shift({ studentMissedKickoffAt: at("05"), mentorKickoffAt: at("12") })).toEqual(nothing);
    // Not started: the full duration follows the new time.
    expect(shift({ mentorKickoffAt: at("12") })).toEqual({ vacancyDays: 0, newKickoffAt: at("15") });
  });
});

describe("a kickoff whose time came while a refund was open", () => {
  const request = (over: Partial<Parameters<typeof refundHeldKickoff>[1][number]> = {}) => ({
    status: "REJECTED" as const,
    createdAt: at("04"),
    decidedAt: at("06"),
    failureClosedAt: null,
    ...over,
  });
  const held = (over: Parameters<typeof request>[0] = {}, reviews: Parameters<typeof refundHeldKickoff>[2] = []) =>
    refundHeldKickoff(run(), [request(over)], reviews);

  it("was held up only when the request covered it and no review was given since", () => {
    expect(held()).toBe(true);
    expect(held({ decidedAt: at("04") })).toBe(false);
    expect(held({ createdAt: at("06"), decidedAt: at("07") })).toBe(false);
    expect(held({ status: "FAILED", decidedAt: at("04"), failureClosedAt: at("08") })).toBe(true);
    expect(held({ status: "FAILED", failureClosedAt: null })).toBe(false);
    expect(held({}, [{ kind: "MENTOR_CHECKPOINT", status: "COMPLETED" }])).toBe(false);
  });

  it("gets a new time from staff only, with the full duration after it", () => {
    expect(kickoffMoveBlocker(run(), { isStaff: true, heldByRefund: true }, NOW)).toBeNull();
    expect(kickoffMoveBlocker(run(), { isStaff: false, heldByRefund: true }, NOW)).not.toBeNull();
    expect(dueDateShift(run(), at("15"), at("05"), NOW)).toMatchObject({ newKickoffAt: at("15") });
  });
});

describe("correcting the report on an earlier kickoff", () => {
  it("turns one absence into the other, or puts back the kickoff that was held", () => {
    const student = run({ studentMissedKickoffAt: at("05"), mentorKickoffAt: at("12") });
    expect(earlierCorrection(student, "MENTOR_ABSENT")).toMatchObject({
      days: 1,
      data: { mentorMissedKickoffAt: at("05"), studentMissedKickoffAt: null },
    });
    const mentor = run({ mentorMissedKickoffAt: at("05"), mentorKickoffAt: at("12") });
    expect(earlierCorrection(mentor, "STUDENT_ABSENT")).toMatchObject({
      days: -1,
      data: { mentorMissedKickoffAt: null, studentMissedKickoffAt: at("05") },
    });
    expect(earlierCorrection(mentor, "HELD")?.data).toEqual({
      mentorMissedKickoffAt: null,
      mentorKickoffAt: at("05"),
      kickoffOutcome: "HELD",
    });
  });

  it("does nothing without one, when it says so already, or when both are on record", () => {
    expect(earlierCorrection(run(), "MENTOR_ABSENT")).toBeNull();
    const mentor = { mentorMissedKickoffAt: at("05") };
    expect(earlierCorrection(run(mentor), "MENTOR_ABSENT")).toBeNull();
    const both = run({ ...mentor, studentMissedKickoffAt: at("06") });
    expect(earlierCorrection(both, "HELD")).toBeNull();
  });
});
