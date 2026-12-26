import { describe, expect, it } from "vitest";

import { REVIEW_ATTEMPTS_PER_MILESTONE, reviewRounds } from "@/lib/learning/review-rounds";

const attempt = (attemptNo: number, status: "IN_REVIEW" | "APPROVED" | "CHANGES_REQUESTED") => ({
  id: `s${attemptNo}`,
  attemptNo,
  status,
});
const nobody = new Set<string>();
const sentBack = Array.from({ length: REVIEW_ATTEMPTS_PER_MILESTONE }, (_, i) =>
  attempt(i + 1, "CHANGES_REQUESTED"),
);

describe("reviewRounds", () => {
  it("starts with every attempt left", () => {
    expect(reviewRounds([], nobody)).toEqual({
      used: 0,
      allowed: REVIEW_ATTEMPTS_PER_MILESTONE,
      exhausted: false,
    });
  });

  it("is exhausted only once the last attempt was sent back", () => {
    expect(reviewRounds(sentBack.slice(1), nobody).exhausted).toBe(true);
    expect(reviewRounds(sentBack.slice(0, -1), nobody).exhausted).toBe(false);
    const last = REVIEW_ATTEMPTS_PER_MILESTONE;
    for (const status of ["IN_REVIEW", "APPROVED"] as const) {
      expect(reviewRounds([...sentBack.slice(0, -1), attempt(last, status)], nobody)).toMatchObject(
        {
          used: last,
          exhausted: false,
        },
      );
    }
  });

  it("each grant adds one attempt, and only on the milestone it names", () => {
    const last = sentBack[sentBack.length - 1]!;
    expect(reviewRounds(sentBack, new Set(["another"])).exhausted).toBe(true);
    const granted = new Set([last.id]);
    expect(reviewRounds(sentBack, granted)).toEqual({
      used: REVIEW_ATTEMPTS_PER_MILESTONE,
      allowed: REVIEW_ATTEMPTS_PER_MILESTONE + 1,
      exhausted: false,
    });
    const third = attempt(REVIEW_ATTEMPTS_PER_MILESTONE + 1, "CHANGES_REQUESTED");
    expect(reviewRounds([third, ...sentBack], granted).exhausted).toBe(true);
  });
});
