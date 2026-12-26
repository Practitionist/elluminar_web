import { describe, expect, it } from "vitest";

import { payoutPosition, SELLER_PAYOUT_WAIT_DAYS } from "@/lib/commerce/payout-eligibility";

describe("what can be paid out of a balance", () => {
  it("waits 45 days", () => expect(SELLER_PAYOUT_WAIT_DAYS).toBe(45));

  it("is what is left after the sales that must wait", () => {
    expect(payoutPosition(100n, 0n)).toEqual({
      balanceMinor: 100n,
      eligibleMinor: 100n,
      waitingMinor: 0n,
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
    });
  });
});
