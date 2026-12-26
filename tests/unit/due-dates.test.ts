import { describe, expect, it } from "vitest";

import { mentorNotice, staffSummary, studentNotice } from "@/lib/learning/due-date-reminders";
import {
  countDays,
  dayFromToday,
  daysNotGiven,
  extensionBlocker,
  lateSpan,
  mentorShouldChange,
  reviewDaysLate,
  reviewDueAt,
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
    expect(extensionBlocker(run, jan(24, "09:59"))).toBeNull();
    expect(extensionBlocker(run, jan(24, "10:00"))).toContain("too long ago");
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
    expect(staffSummary([], 0, jan(20))).toBeNull();
    expect(staffSummary([{ dueAt: jan(10) }, { dueAt: jan(19) }], 3, jan(20))?.body).toBe(
      "Reviews that took longer than 3 days: 2. The longest is 10 days late. Waiting 7 days or more: 1. Change the mentor. Projects past their due date: 3.",
    );
    expect(staffSummary([], 1, jan(20))?.body).toBe("Projects past their due date: 1.");
  });
});
