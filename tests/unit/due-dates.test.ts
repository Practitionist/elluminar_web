import { describe, expect, it } from "vitest";

import { mentorNotice, staffSummary, studentNotice } from "@/lib/learning/due-date-reminders";
import {
  capToFunding,
  countDays,
  dayFromToday,
  daysNotGiven,
  extensionBlocker,
  lateSpan,
  mentorShouldChange,
  reviewDaysLate,
  replayDays,
  reviewDueAt,
  reviewsCanStart,
  spanFromText,
  spanToText,
  waitSpan,
} from "@/lib/learning/due-dates";
import { isPastDue } from "@/lib/learning/project-runs";

/** `day` January 2027, at `time` in India. */
const jan = (day: number, time = "10:00") =>
  new Date(`2027-01-${String(day).padStart(2, "0")}T${time}:00+05:30`);

describe("how long a review may take", () => {
  it("is until the end of the third day in India, at whatever hour the work came in", () => {
    const end = new Date(jan(8, "00:00").getTime() - 1);
    expect(reviewDueAt(jan(4, "00:01"))).toEqual(end);
    expect(reviewDueAt(jan(4, "23:59"))).toEqual(end);
  });

  it("counts whole days late, and from day 7 the mentor should be changed", () => {
    const due = reviewDueAt(jan(4));
    expect(reviewDaysLate(due, jan(7, "23:59"))).toBe(0);
    expect(reviewDaysLate(due, jan(8, "00:00"))).toBe(1);
    expect(mentorShouldChange(due, jan(10, "23:59"))).toBe(false);
    expect(mentorShouldChange(due, jan(11, "00:00"))).toBe(true);
  });
});

describe("the days a student gets back", () => {
  const due = reviewDueAt(jan(4));
  const back = (...args: Parameters<typeof daysNotGiven>) => countDays(daysNotGiven(...args));

  it("are the days beyond 3, and none for a review in time", () => {
    expect(back([lateSpan(due, jan(7))], [])).toBe(0);
    expect(back([lateSpan(due, jan(9))], [])).toBe(2);
  });

  it("are given once when a review is late and the mentor then leaves", () => {
    const late = lateSpan(due, jan(9));
    // Off on the 9th at 10:00, and a new mentor two days later: the 9th and the 10th.
    const vacancy = waitSpan(jan(9), 2);
    expect(back([vacancy], [late])).toBe(1);
    expect(back([late, vacancy], [])).toBe(3);
    expect(back([late], [late])).toBe(0);
  });

  it("are given once when a missed kickoff covers the same days, whichever comes first", () => {
    const late = lateSpan(due, jan(10));
    const kickoff = waitSpan(jan(3), 10);
    expect(back([kickoff], [late])).toBe(7);
    expect(back([late], [kickoff])).toBe(0);
    expect(back([kickoff, late], [])).toBe(10);
  });

  it("can leave a gap, which is kept as two spans", () => {
    const spans = daysNotGiven([waitSpan(jan(1), 5)], [waitSpan(jan(3), 1)]);
    expect(spans.map(spanToText)).toEqual(["2027-01-01/2027-01-02", "2027-01-04/2027-01-05"]);
    expect(spans.map(spanToText).map(spanFromText)).toEqual(spans);
  });

  it("are none for a wait of no days", () => {
    expect(daysNotGiven([waitSpan(jan(4), 0)], [])).toEqual([]);
  });
});

describe("the days on record", () => {
  const on = (reason: string, from: number, days: number, field: "days" | "daysTakenBack" = "days") => ({
    reason,
    field,
    span: waitSpan(jan(from), days),
  });

  it("are kept per reason, so a wrong kickoff report can be undone and a late review stays", () => {
    const after = replayDays([
      on("MISSED_KICKOFF", 3, 10),
      on("LATE_REVIEW", 5, 2),
      on("MISSED_KICKOFF", 3, 10, "daysTakenBack"),
    ]);
    expect(countDays(after.get("MISSED_KICKOFF")!)).toBe(0);
    expect(countDays(after.get("LATE_REVIEW")!)).toBe(2);
  });

  it("can be given again for the same reason after they were taken away", () => {
    const rows = [on("MISSED_KICKOFF", 3, 4), on("MISSED_KICKOFF", 3, 4, "daysTakenBack")];
    expect(countDays(replayDays([...rows, on("MISSED_KICKOFF", 3, 4)]).get("MISSED_KICKOFF")!)).toBe(4);
  });
});

describe("when a review that waits can be given", () => {
  const kickoff = {
    mentorKickoffAt: jan(12),
    kickoffOutcome: null,
    mentorMissedKickoffAt: null,
    studentMissedKickoffAt: null,
  };

  it("is not before a kickoff that is owed, and at once while a free call is ahead", () => {
    expect(reviewsCanStart({ ...kickoff, mentorMissedKickoffAt: jan(3) }, jan(5))).toEqual(jan(12));
    expect(reviewsCanStart(kickoff, jan(5))).toEqual(jan(12));
    expect(reviewsCanStart({ ...kickoff, studentMissedKickoffAt: jan(3) }, jan(5))).toEqual(jan(5));
    expect(reviewsCanStart(kickoff, jan(14))).toEqual(jan(14));
  });
});

describe("the student's one extension", () => {
  const run = {
    status: "IN_PROGRESS" as const,
    dueAt: jan(10),
    dueDateExtendedAt: null,
    notOpen: null,
    vacant: false,
    refundOpen: false,
    markedAgain: false,
    allDone: false,
  };

  it("can be taken before the due date, and after it until the new date is past too", () => {
    expect(extensionBlocker(run, jan(2))).toBeNull();
    expect(extensionBlocker({ ...run, status: "IN_REVIEW" }, jan(12))).toBeNull();
    // The 24th is the new date, and good until its end.
    expect(extensionBlocker(run, jan(24, "23:59"))).toBeNull();
    expect(extensionBlocker(run, jan(25, "00:00"))).toContain("too long ago");
  });

  it("is refused in every state where it would be wasted, doubled or unfair", () => {
    const refused = (over: Partial<Parameters<typeof extensionBlocker>[0]>) =>
      extensionBlocker({ ...run, ...over }, jan(9));
    expect(refused({ dueDateExtendedAt: jan(1) })).toContain("already used");
    expect(refused({ refundOpen: true })).toContain("refund open");
    expect(refused({ markedAgain: true })).toContain("marking this work again");
    expect(refused({ vacant: true })).toContain("no mentor");
    expect(refused({ notOpen: "Opens at the kickoff." })).toBe("Opens at the kickoff.");
    expect(refused({ allDone: true })).toContain("handed in everything");
    expect(refused({ dueAt: null })).toContain("in progress");
    for (const status of ["PENDING_KICKOFF", "PASSED", "FAILED", "WITHDRAWN", "REFUNDED"] as const) {
      expect(refused({ status })).toContain("in progress");
    }
  });
});

describe("more time on a project that a licence pays for", () => {
  const license = { status: "ACTIVE" as const, endsAt: jan(20) };
  const paidBy = (over: Partial<Parameters<typeof capToFunding>[0]>) =>
    capToFunding({ orgLicense: null, programEnrollment: null, ...over }, jan(10), jan(24), jan(9));

  it("stops at the end of the licence, also that of a programme seat", () => {
    expect(paidBy({}).dueAt).toEqual(jan(24));
    expect(paidBy({ orgLicense: { ...license, endsAt: jan(30) } }).dueAt).toEqual(jan(24));
    expect(paidBy({ orgLicense: license }).dueAt).toEqual(jan(20));
    expect(paidBy({ programEnrollment: { licenseSeat: { license } } }).dueAt).toEqual(jan(20));
  });

  it("is refused when the licence has ended or leaves no extra day", () => {
    const refused = (over: { status?: "CANCELLED"; endsAt?: Date }) =>
      paidBy({ orgLicense: { ...license, ...over } }).blocked;
    expect(refused({ endsAt: jan(10, "23:59") })).toContain("no more time to add");
    expect(refused({ endsAt: jan(8) })).toContain("has ended");
    expect(refused({ status: "CANCELLED" })).toContain("has ended");
  });
});

describe("a due date", () => {
  it("has passed when its day is over in India", () => {
    expect(isPastDue(jan(10), jan(10, "23:59"))).toBe(false);
    expect(isPastDue(jan(10), jan(11, "00:00"))).toBe(true);
    expect(isPastDue(null, jan(11))).toBe(false);
  });

  it("is looked up by whole Indian days", () => {
    expect(dayFromToday(jan(10, "05:30"), 1)).toEqual({
      gte: jan(11, "00:00"),
      lt: jan(12, "00:00"),
    });
  });
});

describe("what people are told", () => {
  const run = { dueAt: jan(10), dueDateExtendedAt: null, project: { title: "Search" } };

  it("names the date, and the extension only while it can still be taken", () => {
    for (const when of ["soon", "tomorrow", "past"] as const) {
      expect(studentNotice(run, when).body).toMatch(/10 Jan 2027.*14 days once/);
      expect(studentNotice({ ...run, dueDateExtendedAt: jan(1) }, when).body).not.toContain("14");
    }
    expect(
      mentorNotice({ title: "Search", dueAt: jan(10), what: "final marking" }).body,
    ).toMatch(/final marking.*10 Jan 2027/);
  });

  it("is one summary for staff, and nothing when nothing is late", () => {
    const none = { reviewsLate: 0, longestDays: 0, toChange: 0, projectsPastDue: 0 };
    expect(staffSummary(none)).toBeNull();
    expect(
      staffSummary({ reviewsLate: 2, longestDays: 10, toChange: 1, projectsPastDue: 3 })?.body,
    ).toBe(
      "Reviews that took longer than 3 days: 2. The longest is 10 days late. Waiting 7 days or more: 1. Change the mentor. Projects past their due date: 3.",
    );
    expect(staffSummary({ ...none, projectsPastDue: 1 })?.body).toBe("Projects past their due date: 1.");
  });
});
