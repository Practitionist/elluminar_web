import { describe, expect, it } from "vitest";

import {
  hasSaleInDoubt,
  nextPayout,
  payoutPosition,
  SELLER_PAYOUT_WAIT_DAYS,
  type UnpaidEntry,
} from "@/lib/commerce/payout-eligibility";
import { entryInWords } from "@/lib/commerce/payout-lines";

let id = 0;
const entry = (amountMinor: bigint, over: Partial<UnpaidEntry> = {}): UnpaidEntry => ({
  id: `e${++id}`,
  amountMinor,
  waiting: false,
  payoutId: null,
  saleId: `s${id}`,
  ...over,
});
const waiting = { waiting: true };

describe("what can be paid out", () => {
  it("waits 45 days", () => expect(SELLER_PAYOUT_WAIT_DAYS).toBe(45));

  it("is every entry that need not wait, and exactly their sum", () => {
    const ready = [entry(100n), entry(40n), entry(-30n)];
    expect(nextPayout([...ready, entry(30n, waiting)])).toEqual({ lines: ready, amountMinor: 110n });
    expect(payoutPosition([entry(100n), entry(30n, waiting)])).toEqual({
      balanceMinor: 130n,
      preparedMinor: 0n,
      eligibleMinor: 100n,
      waitingMinor: 30n,
    });
  });

  it("is nothing while more was given back than earned, and what waits is only what is really owed", () => {
    expect(payoutPosition([entry(-80n)])).toEqual({
      balanceMinor: -80n,
      preparedMinor: 0n,
      eligibleMinor: 0n,
      waitingMinor: 0n,
    });
    expect(payoutPosition([entry(-80n), entry(100n, waiting)])).toMatchObject({
      balanceMinor: 20n,
      eligibleMinor: 0n,
      waitingMinor: 20n,
    });
  });

  it("leaves out what a prepared payout lists already", () => {
    const listed = entry(100n, { payoutId: "p" });
    const later = entry(-20n);
    expect(nextPayout([listed, later])).toEqual({ lines: [later], amountMinor: -20n });
    expect(payoutPosition([listed, later, entry(50n)])).toEqual({
      balanceMinor: 130n,
      preparedMinor: 100n,
      eligibleMinor: 30n,
      waitingMinor: 0n,
    });
  });
});

describe("the warning on a prepared payout", () => {
  const listed = entry(100n, { payoutId: "p", saleId: "sale" });
  const back = { saleId: "sale" };

  it("stays while a listed sale is on hold or its return is in no paid payout", () => {
    expect(hasSaleInDoubt([listed, entry(50n, waiting), entry(-20n)], "p")).toBe(false);
    expect(hasSaleInDoubt([{ ...listed, waiting: true }], "p")).toBe(true);
    expect(hasSaleInDoubt([listed, entry(-100n, back)], "p")).toBe(true);
    expect(hasSaleInDoubt([listed, entry(-50n, back)], "p")).toBe(true);
    // Both are lines of this payout, so it pays for nothing that came back.
    expect(hasSaleInDoubt([listed, entry(-100n, { ...back, payoutId: "p" })], "p")).toBe(false);
  });
});

describe("the lines of a payout in words", () => {
  const words = (over: Partial<Parameters<typeof entryInWords>[0]>) =>
    entryInWords({ kind: "SALE", memo: null, refundId: null, orderItem: null, ...over });

  it("say what was sold, given back or reviewed", () => {
    const orderItem = { title: "Postgres" };
    expect(words({ orderItem })).toEqual({ label: "Sale", detail: "Postgres" });
    expect(words({ kind: "REFUND", memo: "Refund: Postgres", orderItem })).toEqual({
      label: "Refund",
      detail: "Postgres",
    });
    expect(words({ kind: "MENTOR_FEE", memo: "Mentor fee: Rate limiter" })).toEqual({
      label: "Review fee",
      detail: "Rate limiter",
    });
    expect(words({ kind: "ADJUSTMENT", refundId: "r", orderItem }).label).toBe(
      "Refund did not go through",
    );
  });
});
