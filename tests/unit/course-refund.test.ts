import { describe, expect, it } from "vitest";

import { courseRefundBlocker, type CourseRefundState } from "@/lib/commerce/course-refund";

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
