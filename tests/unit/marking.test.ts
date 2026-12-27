import { describe, expect, it } from "vitest";

import { shortBrief } from "@/lib/credentials/public-view";
import { appealBlocker, type AppealableVerdict } from "@/lib/learning/appeals";
import { levelReached, markingGaps, overallScoreBps, reviewedWorkText } from "@/lib/learning/marking";
import { mentorBlocker } from "@/lib/learning/mentor-assignments";

const guide = [
  { id: "a", name: "Works", weightBps: 6000 },
  { id: "b", name: "Reads well", weightBps: 4000 },
];
const score = (rubricCriterionId: string, scoreBps: number) => ({ rubricCriterionId, scoreBps });

describe("the overall result", () => {
  it("is weighted, and a real zero counts", () => {
    expect(overallScoreBps(guide, [score("a", 9000), score("b", 7000)])).toBe(8200);
    expect(overallScoreBps(guide, [score("a", 9000), score("b", 0)])).toBe(5400);
  });

  it("does not exist while a criterion has no score", () => {
    expect(overallScoreBps(guide, [score("a", 9000)])).toBeNull();
    expect(overallScoreBps([], [])).toBeNull();
  });

  it("stays within 0 to 100% when the weights do not add up to 100%", () => {
    const odd = [{ id: "a", weightBps: 4000 }];
    expect(overallScoreBps(odd, [score("a", 10_000)])).toBe(10_000);
  });
});

describe("a final marking that is not complete", () => {
  it("names what is missing", () => {
    expect(markingGaps(guide, [score("a", 1)])).toBe(
      "Give every criterion a score. Missing: Reads well.",
    );
    expect(markingGaps(guide, [])).toContain("Works, Reads well");
    expect(markingGaps(guide, [score("a", 0), score("b", 0)])).toBeNull();
  });

  it("refuses a criterion of another guide, one scored twice, and an empty guide", () => {
    expect(markingGaps(guide, [score("a", 1), score("b", 1), score("c", 1)])).toContain("isn't in");
    expect(markingGaps(guide, [score("a", 1), score("a", 2), score("b", 1)])).toContain("twice");
    expect(markingGaps([], [])).toContain("guide is empty");
  });
});

describe("the level a score reaches", () => {
  const levels = [
    { label: "Exceeds", scoreBps: 9000 },
    { label: "Meets", scoreBps: 7000 },
  ];
  it.each([
    [6999, undefined],
    [7000, "Meets"],
    [8999, "Meets"],
    [10_000, "Exceeds"],
  ])("%i", (bps, label) => {
    expect(levelReached(levels, bps)?.label).toBe(label);
  });
});

describe("who can appeal, and when", () => {
  const NOW = new Date("2027-01-20T10:00:00Z");
  const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
  const failed = (over: Partial<AppealableVerdict> = {}): AppealableVerdict => ({
    decision: "FAIL",
    completedAt: daysAgo(3),
    appeal: null,
    supersedesReview: null,
    projectRun: { userId: "student", orderItem: null },
    ...over,
  });
  const ask = (verdict: AppealableVerdict | null, status: "FAILED" | "PASSED" = "FAILED") =>
    appealBlocker({ status }, verdict, NOW);

  it("a FAIL, for 14 days", () => {
    expect(ask(failed())).toBeNull();
    expect(ask(failed({ completedAt: daysAgo(14) }))).toBeNull();
    expect(ask(failed({ completedAt: daysAgo(14.01) }))).toContain("time to appeal ended");
  });

  it("and the time a refund held it that staff started doesn't count, once for all attempts", () => {
    type Hold = NonNullable<AppealableVerdict["projectRun"]["orderItem"]>["refunds"][number];
    const hold = (over: Partial<Hold>): Hold => ({
      requestedById: "staff",
      status: "REJECTED",
      createdAt: daysAgo(18),
      decidedAt: daysAgo(8),
      processedAt: null,
      failureClosedAt: null,
      ...over,
    });
    const after = (...refunds: Hold[]) =>
      ask(failed({ completedAt: daysAgo(20), projectRun: { userId: "student", orderItem: { refunds } } }));
    const ended = "time to appeal ended";
    expect(after()).toContain(ended);
    expect(after(hold({}))).toBeNull();
    // Still open, and one that failed and was tried again from the same moment.
    expect(after(hold({ status: "PROCESSING" }))).toBeNull();
    const attempts = [hold({ status: "FAILED", createdAt: daysAgo(10), failureClosedAt: daysAgo(7) }), hold({ createdAt: daysAgo(10), decidedAt: daysAgo(5) })];
    // 5 days, not 8: the 6 days that are missing don't come back.
    expect(after(...attempts)).toContain(ended);
    expect(after(hold({ requestedById: "student" }))).toContain(ended);
    expect(after(hold({ createdAt: daysAgo(5), decidedAt: daysAgo(0) }))).toContain(ended);
  });

  it("not a PASS, and not without a final marking", () => {
    expect(ask(failed({ decision: "PASS" }), "PASSED")).toContain("did not pass");
    expect(ask(null)).toContain("did not pass");
  });

  it("once, and never the result of an appeal; a FAIL after other new work can be appealed", () => {
    expect(ask(failed({ appeal: { status: "DECLINED" } }))).toContain("already appealed");
    const after = (status: "ACCEPTED" | "DECLINED") =>
      ask(failed({ supersedesReview: { appeal: { status } } }));
    expect(after("ACCEPTED")).toContain("final");
    expect(after("DECLINED")).toBeNull();
    expect(ask(failed({ supersedesReview: { appeal: null } }))).toBeNull();
  });

  it("the mentor who gave the marking cannot take the appeal", () => {
    const mentor = {
      userId: "m",
      status: "ACTIVE" as const,
      level: "SENIOR" as const,
      maxActiveRuns: 5,
      user: { banned: false, banExpires: null },
    };
    const run = { userId: "s", requestedMentorLevel: null };
    const blocked = (appealedReviewerId: string) =>
      mentorBlocker({ mentor, activeRuns: 0, run, appealedReviewerId });
    expect(blocked("m")).toContain("under appeal");
    expect(blocked("other")).toBeNull();
  });
});

describe("the short brief on a public page", () => {
  it("is the first paragraph, cut between words", () => {
    expect(shortBrief("Build an API.\nFor payments.\n\nSecret detail.")).toBe(
      "Build an API. For payments.",
    );
    const long = shortBrief("word ".repeat(200));
    expect(long.length).toBeLessThanOrEqual(281);
    expect(long).toMatch(/word…$/);
    expect(shortBrief("")).toBe("");
  });
});

describe("the line that says what a review was about", () => {
  const work = (title: string, position: number, attemptNo: number) => ({
    stepSubmission: { attemptNo, projectStep: { title, position } },
  });

  it("names each hand-in in the order of the steps, and says nothing without any", () => {
    expect(reviewedWorkText([work("Report", 1, 1), work("Service", 0, 3)])).toBe(
      "Work reviewed: Service (attempt 3), Report (attempt 1).",
    );
    expect(reviewedWorkText([])).toBeNull();
  });
});
