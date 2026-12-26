import { describe, expect, it } from "vitest";

import { payoutPosition, SELLER_PAYOUT_WAIT_DAYS } from "@/lib/commerce/payout-eligibility";

describe("what can be paid out of a balance", () => {
  it("waits 45 days", () => expect(SELLER_PAYOUT_WAIT_DAYS).toBe(45));

  it("is what is left after the sales that must wait", () => {
    expect(payoutPosition(100n, 0n)).toEqual({
      balanceMinor: 100n,
      eligibleMinor: 100n,
      waitingMinor: 0n,
      alreadySentMaxMinor: 100n,
    });
    expect(payoutPosition(100n, 30n)).toMatchObject({ eligibleMinor: 70n, waitingMinor: 30n });
  });

  it("is nothing when the waiting sales exceed it, because one of them was already paid out", () => {
    expect(payoutPosition(50n, 80n)).toMatchObject({ eligibleMinor: 0n, waitingMinor: 50n });
  });

  it("is nothing while the seller owes the platform", () => {
    expect(payoutPosition(-80n, 0n)).toEqual({
      balanceMinor: -80n,
      eligibleMinor: 0n,
      waitingMinor: 0n,
      alreadySentMaxMinor: 0n,
    });
  });

  it("lets a transfer already made be recorded up to the balance plus what was taken back since", () => {
    const max = (...args: Parameters<typeof payoutPosition>) =>
      payoutPosition(...args).alreadySentMaxMinor;
    expect(max(100n, 100n)).toBe(100n);
    // The only sale was reversed after the transfer.
    expect(max(0n, 0n, 80n)).toBe(80n);
    expect(max(30n, 0n, 80n)).toBe(110n);
    // The transfer was recorded, so the seller owes it and nothing more can be recorded.
    expect(max(-80n, 0n, 80n)).toBe(0n);
    expect(max(-80n, 0n)).toBe(0n);
    // A refund that failed gave back more than was taken since the last payout.
    expect(max(50n, 0n, -20n)).toBe(50n);
  });
});
