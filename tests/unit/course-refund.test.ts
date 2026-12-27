import { describe, expect, it } from "vitest";

import {
  courseRefundBlocker,
  courseRefundInWords,
  type CourseRefundState,
  courseRefundTerms,
  seatRefundableUntil,
} from "@/lib/commerce/course-refund";

const ASKED = new Date("2027-01-10T06:00:00Z");
const days = (n: number) => new Date(ASKED.getTime() + n * 86_400_000);
const lessons = Array.from({ length: 10 }, (_, i) => ({
  id: `l${i}`,
  createdAt: days(-100),
  archivedAt: null as Date | null,
}));
const done = (count: number, completedAt: Date | null) =>
  lessons.slice(0, count).map((l) => ({ lessonId: l.id, completedAt }));

const state = (
  over: Partial<NonNullable<CourseRefundState["enrollment"]>> = {},
  refundableUntil: Date | null = days(5),
): CourseRefundState => ({
  refundRuleVersion: 1,
  refundableUntil,
  enrollment: { completedAt: null, cohortStartsAt: null, lessons, completions: [], ...over },
});

describe("whether a course can be refunded", () => {
  it("is judged at the moment asked about, not later", () => {
    expect(courseRefundBlocker(state({ completions: done(10, days(1)) }), ASKED)).toBeNull();
    expect(courseRefundBlocker(state({ completedAt: days(1) }), ASKED)).toBeNull();
    expect(courseRefundBlocker(state({ cohortStartsAt: days(1) }), ASKED)).toBeNull();
    expect(courseRefundBlocker(state(), ASKED)).toBeNull();
  });

  it("ends with the window, more than 30% done, completion, or the cohort's start", () => {
    expect(courseRefundBlocker(state({}, days(-1)), ASKED)).toContain("window");
    expect(courseRefundBlocker(state({}, null), ASKED)).toContain("window");
    expect(courseRefundBlocker(state({ completions: done(3, days(-1)) }), ASKED)).toBeNull();
    expect(courseRefundBlocker(state({ completions: done(4, days(-1)) }), ASKED)).toContain("30%");
    expect(courseRefundBlocker(state({ completions: done(4, null) }), ASKED)).toContain("30%");
    expect(courseRefundBlocker(state({ completedAt: days(-1) }), ASKED)).toContain("Completed");
    expect(courseRefundBlocker(state({ cohortStartsAt: days(-1) }), ASKED)).toContain("cohort");
  });

  it("counts the lessons the course had then: one archived since still counts", () => {
    const later = lessons.map((l, i) => (i >= 5 ? { ...l, archivedAt: days(1) } : l));
    expect(
      courseRefundBlocker(state({ lessons: later, completions: done(3, days(-1)) }), ASKED),
    ).toBeNull();
    const before = lessons.map((l, i) => (i >= 5 ? { ...l, archivedAt: days(-1) } : l));
    expect(
      courseRefundBlocker(state({ lessons: before, completions: done(3, days(-1)) }), ASKED),
    ).toContain("30%");
  });
});

describe("a seat in a cohort", () => {
  const seat = (
    cohort: CourseRefundState["cohort"],
    over: Parameters<typeof state>[0] = {},
    refundableUntil: Date | null = days(5),
  ) => ({ ...state({ cohortStartsAt: days(20), ...over }, refundableUntil), cohort });
  const beforeStart = (startsAt: Date) => new Date(startsAt.getTime() - 1);

  it("is refundable until the window or the start, whichever is first, and the page says the same", () => {
    expect(courseRefundTerms(seat(null), ASKED)).toEqual({ why: "WINDOW", blocked: null, until: days(5) });
    const soon = courseRefundTerms(seat(null, { cohortStartsAt: days(2) }), ASKED);
    expect(soon.until).toEqual(beforeStart(days(2)));
    for (const at of [days(2), days(4)]) {
      expect(courseRefundBlocker(seat(null, { cohortStartsAt: days(2) }), at)).toContain("cohort starts");
    }
    expect(courseRefundBlocker(seat(null, { cohortStartsAt: days(2) }), soon.until!)).toBeNull();
    expect(seatRefundableUntil({ refundWindowDays: 14, startsAt: days(2) }, ASKED)).toEqual(beforeStart(days(2)));
    expect(seatRefundableUntil({ refundWindowDays: 14, startsAt: days(30) }, ASKED)).toEqual(days(14));
    expect(seatRefundableUntil({ refundWindowDays: 0, startsAt: days(30) }, ASKED)).toBeNull();
  });

  it("that was moved after the order stays refundable until the new start, from the move on", () => {
    const moved = seat({ cancelled: false, movedAt: [days(-1)] }, {}, days(-3));
    expect(courseRefundTerms(moved, ASKED)).toEqual({
      why: "COHORT_MOVED",
      blocked: null,
      until: beforeStart(days(20)),
    });
    expect(courseRefundBlocker(moved, days(-2))).toContain("window");
    expect(courseRefundBlocker(moved, days(20))).not.toBeNull();
    const done = seat({ cancelled: false, movedAt: [days(-1)] }, { completions: allDone() }, days(-3));
    expect(courseRefundBlocker(done, ASKED)).toContain("30%");
  });

  it("that was cancelled is always refundable", () => {
    const cancelled = seat(
      { cancelled: true, movedAt: [] },
      { cohortStartsAt: days(-9), completedAt: days(-2), completions: allDone() },
      null,
    );
    expect(courseRefundBlocker(cancelled, ASKED)).toBeNull();
    expect(courseRefundInWords(courseRefundTerms(cancelled, ASKED))).toContain("everything you paid");
  });
});

const allDone = () => done(10, days(-2));
