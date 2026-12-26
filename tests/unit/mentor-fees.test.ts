import { describe, expect, it } from "vitest";

import {
  feeForReview,
  MentorFeeRateMissingError,
  mentorFeeSnapshot,
} from "@/lib/commerce/mentor-fees";

const rate = (
  reviewKind: "MENTOR_CHECKPOINT" | "MENTOR_FINAL" | "DEFENSE",
  amountMinor: bigint,
) => ({
  reviewKind,
  amountMinor,
  currency: "INR",
});
const checkpoint = rate("MENTOR_CHECKPOINT", 100n);
const final = rate("MENTOR_FINAL", 200n);
const defense = rate("DEFENSE", 300n);
const sprint = { tier: "SPRINT" as const, defenseRequired: false };
const capstone = { tier: "CAPSTONE" as const, defenseRequired: false };

describe("mentorFeeSnapshot", () => {
  it("copies the rate of each review the project can have", () => {
    expect(mentorFeeSnapshot(capstone, [checkpoint, final, defense])).toEqual({
      checkpointFeeMinor: 100n,
      finalFeeMinor: 200n,
      defenseFeeMinor: 300n,
      feeCurrency: "INR",
    });
  });

  it("asks for no defense fee on a Sprint, unless that Sprint has a defense", () => {
    expect(mentorFeeSnapshot(sprint, [checkpoint, final]).defenseFeeMinor).toBeNull();
    expect(() =>
      mentorFeeSnapshot({ ...sprint, defenseRequired: true }, [checkpoint, final]),
    ).toThrow(MentorFeeRateMissingError);
  });

  it("names every missing rate, and treats a zero as missing", () => {
    expect(() => mentorFeeSnapshot(capstone, [rate("MENTOR_FINAL", 0n)])).toThrow(
      "CAPSTONE projects: MENTOR_CHECKPOINT, MENTOR_FINAL, DEFENSE",
    );
  });

  it("refuses rates in two currencies", () => {
    expect(() => mentorFeeSnapshot(sprint, [checkpoint, { ...final, currency: "USD" }])).toThrow(
      "more than one currency",
    );
  });
});

describe("feeForReview", () => {
  it("throws for a review the assignment has no fee for, instead of paying nothing", () => {
    const fees = mentorFeeSnapshot(sprint, [checkpoint, final]);
    expect(feeForReview(fees, "MENTOR_FINAL")).toBe(200n);
    expect(() => feeForReview(fees, "DEFENSE")).toThrow("no fee");
  });
});
