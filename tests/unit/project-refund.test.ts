import { describe, expect, it } from "vitest";

import {
  halfRefundMinor,
  projectRefund,
  refundInWords,
  refundMinor,
  type RefundState,
} from "@/lib/commerce/project-refund";

const DAY = 86_400_000;
const NOW = new Date("2027-01-20T10:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

const mentor = (unassignedAt: Date | null = null) => ({ role: "PRIMARY" as const, unassignedAt });
const review = (over: Partial<RefundState["projectReviews"][number]> = {}) => ({
  kind: "MENTOR_CHECKPOINT" as const,
  status: "COMPLETED" as const,
  completedAt: daysAgo(1),
  ...over,
});
/** Started twenty days ago, with its mentor, and nothing reviewed. */
const run = (over: Partial<RefundState> = {}): RefundState => ({
  status: "IN_PROGRESS",
  mentorKickoffAt: daysAgo(20),
  kickoffOutcome: null,
  mentorMissedKickoffAt: null,
  studentMissedKickoffAt: null,
  startedAt: daysAgo(25),
  mentorAssignments: [mentor()],
  projectReviews: [],
  orderItem: { refundRuleVersion: 1 },
  ...over,
});

const NOT_STARTED = { share: "FULL", why: "NOT_STARTED" };
const MISSED = { share: "FULL", why: "MENTOR_MISSED_KICKOFF" };
const NO_MENTOR = { share: "FULL", why: "NO_MENTOR" };
const HALF = { share: "HALF", why: "NOT_REVIEWED" };
const REVIEWED = { share: "NONE", why: "REVIEWED" };

describe("projectRefund", () => {
  it("is full until the kickoff time, also after a mentor is assigned, and half from then on", () => {
    const at = new Date(NOW.getTime() + 60_000);
    expect(projectRefund(run({ status: "PENDING_KICKOFF", mentorKickoffAt: null }), NOW)).toEqual(NOT_STARTED);
    expect(projectRefund(run({ mentorKickoffAt: at }), NOW)).toEqual(NOT_STARTED);
    expect(projectRefund(run({ mentorKickoffAt: at }), at)).toEqual(HALF);
  });

  it("stays full while a cancelled kickoff has no new time, and when it came with no mentor", () => {
    expect(projectRefund(run({ mentorKickoffAt: null }), NOW)).toEqual(NOT_STARTED);
    const missed = run({ mentorKickoffAt: daysAgo(1), mentorAssignments: [mentor(daysAgo(2))] });
    expect(projectRefund(missed, NOW)).toEqual(NOT_STARTED);
  });

  it("is half until a mentor's review is completed, whatever it decided", () => {
    for (const kind of ["MENTOR_CHECKPOINT", "MENTOR_FINAL", "DEFENSE"] as const) {
      expect(projectRefund(run({ projectReviews: [review({ kind })] }), NOW)).toEqual(REVIEWED);
    }
    for (const other of [
      review({ status: "PENDING", completedAt: null }),
      review({ status: "IN_PROGRESS", completedAt: null }),
      review({ status: "CANCELLED", completedAt: null }),
      review({ kind: "AI_FIRST_PASS" }),
    ]) {
      expect(projectRefund(run({ projectReviews: [other] }), NOW)).toEqual(HALF);
    }
  });

  it("judges the moment the student asked: a review completed later does not count", () => {
    const reviewed = run({ projectReviews: [review({ completedAt: daysAgo(1) })] });
    expect(projectRefund(reviewed, daysAgo(2))).toEqual(HALF);
    expect(projectRefund(reviewed, daysAgo(1))).toEqual(REVIEWED);
  });

  it("is full again after 7 days without a mentor, not a moment earlier, also after a review", () => {
    const vacant = (since: Date, reviews = [review()]) =>
      run({ mentorAssignments: [mentor(since)], projectReviews: reviews });
    const almost = new Date(daysAgo(7).getTime() + 1);
    expect(projectRefund(vacant(almost), NOW)).toEqual(REVIEWED);
    expect(projectRefund(vacant(almost, []), NOW)).toEqual(HALF);
    expect(projectRefund(vacant(daysAgo(7)), NOW)).toEqual(NO_MENTOR);
  });

  it("is full after the mentor missed the kickoff, until one is held", () => {
    expect(projectRefund(run({ kickoffOutcome: "MENTOR_ABSENT" }), NOW)).toEqual(MISSED);
    const owed = { mentorMissedKickoffAt: daysAgo(20) };
    // The new time is ahead, has passed without a report, and was missed by either of them.
    expect(projectRefund(run({ ...owed, mentorKickoffAt: daysAgo(-1) }), NOW)).toEqual(MISSED);
    expect(projectRefund(run({ ...owed, mentorKickoffAt: daysAgo(1) }), NOW)).toEqual(MISSED);
    expect(projectRefund(run({ ...owed, kickoffOutcome: "MENTOR_ABSENT" }), NOW)).toEqual(MISSED);
    expect(projectRefund(run({ ...owed, kickoffOutcome: "STUDENT_ABSENT" }), NOW)).toEqual(MISSED);
    expect(projectRefund(run({ ...owed, kickoffOutcome: "HELD" }), NOW)).toEqual(HALF);
  });

  it("does not change when the student missed the kickoff, nor while a free new one is ahead", () => {
    expect(projectRefund(run({ kickoffOutcome: "STUDENT_ABSENT" }), NOW)).toEqual(HALF);
    const free = { studentMissedKickoffAt: daysAgo(5), mentorKickoffAt: daysAgo(-3) };
    expect(projectRefund(run(free), NOW)).toEqual(HALF);
    expect(projectRefund(run({ ...free, projectReviews: [review()] }), NOW)).toEqual(REVIEWED);
    expect(projectRefund(run({ ...free, mentorKickoffAt: null }), NOW)).toEqual(HALF);
  });

  it("is nothing for a run that is over, however long it had no mentor", () => {
    for (const status of ["PASSED", "FAILED", "WITHDRAWN", "REFUNDED"] as const) {
      const over = run({ status, mentorAssignments: [mentor(daysAgo(30))] });
      expect(projectRefund(over, NOW)).toEqual({ share: "NONE", why: "OVER" });
    }
  });
});

describe("the amount", () => {
  it("is half of what was paid in whole paise, and an odd paisa goes to the student", () => {
    expect(halfRefundMinor(100n)).toBe(50n);
    expect(halfRefundMinor(101n)).toBe(51n);
    expect(halfRefundMinor(1n)).toBe(1n);
    expect(refundMinor(projectRefund(run(), NOW), 118_001n)).toBe(59_001n);
    expect(refundMinor({ share: "FULL", why: "NOT_STARTED" }, 118_001n)).toBe(118_001n);
    expect(refundMinor({ share: "NONE", why: "REVIEWED" }, 118_001n)).toBe(0n);
  });
});

describe("what the student reads before they confirm", () => {
  const words = (state: RefundState) =>
    refundInWords(projectRefund(state, NOW), state, { totalMinor: 118_000n }, NOW);

  it("names the amount and until when", () => {
    // 04:30 UTC is 10:00 in India, on every server.
    const ahead = words(run({ mentorKickoffAt: new Date("2027-01-25T04:30:00Z") }));
    expect(ahead).toContain("₹1,180");
    expect(ahead).toContain("25 Jan 2027");
    expect(words(run())).toContain("₹590 of ₹1,180");
    expect(words(run())).toContain("contact support before you ask");
    expect(words(run({ kickoffOutcome: "MENTOR_ABSENT" }))).toContain("until a new kickoff has been held");
    expect(words(run({ projectReviews: [review()] }))).toContain("can't get money back");
  });

  it("names the day everything opens for a student who lost their mentor", () => {
    expect(words(run({ mentorAssignments: [mentor(daysAgo(2))] }))).toContain("25 Jan 2027");
    expect(words(run({ mentorAssignments: [mentor(daysAgo(8))] }))).toContain("everything");
  });
});
