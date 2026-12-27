import { describe, expect, it } from "vitest";

import {
  courseRefundBlocker,
  courseRefundInWords,
  type CourseRefundState,
  courseRefundTerms,
  movedSeatInWords,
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

  const move = (movedAt: number, from: number, to: number) => ({ movedAt: days(movedAt), from: days(from), to: days(to) });
  /** Ordered 9 days ago for a start in 40 days, with a window until day 5, and moved since. */
  const movedSeat = (moves: Array<ReturnType<typeof move>>, over: Parameters<typeof state>[0] = {}, until: Date | null = days(5)) =>
    seat({ cancelled: false, moves }, { cohortStartsAt: moves.at(-1)!.to, ...over }, until);

  it("that was moved after the order stays refundable until the new start, from the move on", () => {
    const moved = movedSeat([move(-1, 10, 20)], {}, days(-3));
    expect(courseRefundTerms(moved, ASKED)).toEqual({
      why: "COHORT_MOVED",
      blocked: null,
      until: beforeStart(days(20)),
    });
    expect(courseRefundBlocker(moved, days(-2))).toContain("window");
    expect(courseRefundBlocker(moved, days(20))).not.toBeNull();
    const done = movedSeat([move(-1, 10, 20)], { completions: allDone() }, days(-3));
    expect(courseRefundBlocker(done, ASKED)).toContain("30%");
  });

  it("that was moved to an earlier day keeps the window it was sold with, also past the new start", () => {
    const sooner = movedSeat([move(0, 40, 1)], {}, days(13));
    expect(courseRefundTerms(sooner, ASKED)).toEqual({ why: "WINDOW", blocked: null, until: days(13) });
    for (const at of [days(1), days(12), days(13)]) expect(courseRefundBlocker(sooner, at)).toBeNull();
    expect(courseRefundBlocker(sooner, new Date(days(13).getTime() + 1))).toContain("window");
    const done = movedSeat([move(0, 40, 1)], { completions: done10At(2) }, days(13));
    expect(courseRefundBlocker(done, days(3))).toContain("30%");
  });

  it("leaves at least 7 days from the move, whatever was sold and however soon it starts", () => {
    for (const until of [days(-3), days(2), null]) {
      const terms = courseRefundTerms(movedSeat([move(0, 40, 1)], {}, until), ASKED);
      expect(terms).toEqual({ why: "COHORT_MOVED", blocked: null, until: days(7) });
    }
    // What was sold ended with the first start, not with the window.
    expect(courseRefundTerms(movedSeat([move(0, 3, 1)], {}, days(30)), ASKED).until).toEqual(days(7));
  });

  it("is never worse off after another move, and moves don't add up", () => {
    const late = move(-2, 40, 60);
    const soon = move(-1, 60, 4);
    const both = movedSeat([soon, late]);
    expect(courseRefundTerms(both, ASKED).until).toEqual(beforeStart(days(60)));
    const thrice = movedSeat([move(-6, 40, 3), move(-5, 3, 2), move(-4, 2, 1)], {}, days(-7));
    expect(courseRefundTerms(thrice, ASKED).until).toEqual(days(3));
    // Each step only adds, whichever way the start went.
    for (const moves of [[late], [late, soon], [soon], [move(-3, 40, 2), move(-1, 2, 9)]]) {
      for (let n = 1; n < moves.length; n++) {
        const before = courseRefundTerms(movedSeat(moves.slice(0, n)), ASKED).until!;
        expect(courseRefundTerms(movedSeat(moves), ASKED).until!.getTime()).toBeGreaterThanOrEqual(before.getTime());
      }
    }
  });

  it("is judged with the start it had when the buyer asked, not with a later one", () => {
    const moved = movedSeat([move(3, 2, 30)], {}, days(5));
    expect(courseRefundTerms(moved, ASKED)).toEqual({ why: "WINDOW", blocked: null, until: beforeStart(days(2)) });
    expect(courseRefundBlocker(moved, days(2))).toContain("cohort starts");
  });

  it("that was cancelled is always refundable", () => {
    const cancelled = seat(
      { cancelled: true, moves: [] },
      { cohortStartsAt: days(-9), completedAt: days(-2), completions: allDone() },
      null,
    );
    expect(courseRefundBlocker(cancelled, ASKED)).toBeNull();
    expect(courseRefundInWords(courseRefundTerms(cancelled, ASKED))).toContain("everything you paid");
    const { finished } = courseRefundTerms(cancelled, ASKED);
    expect(finished).toEqual({ certificateEnds: false });
  });

  it("that was cancelled a moment after it was moved is told as cancelled, not with a date it has not", () => {
    const terms = courseRefundTerms(seat({ cancelled: true, moves: [move(-1, 10, 20)] }), ASKED);
    expect(movedSeatInWords({ terms, asked: false })).toBe(courseRefundInWords(terms));
  });

  it("that was cancelled is left to whoever had completed the course by then, with what it costs them", () => {
    const over = (certificateEnds: boolean, completedAt: Date | null = days(-2)) =>
      courseRefundTerms(seat({ cancelled: true, moves: [] }, { completedAt, certificateEnds }), ASKED);
    expect(over(true, null).finished).toBeUndefined();
    expect(over(true, days(1)).finished).toBeUndefined();
    const words = courseRefundInWords(over(true));
    expect(words).toContain("you keep it and your certificate");
    expect(words).toContain("Your access and your certificate then end");
    expect(courseRefundInWords(over(false))).not.toContain("certificate");
    expect(over(true).blocked).toBeNull();
  });
});

const done10At = (day: number) => done(10, days(day));
const allDone = () => done(10, days(-2));
