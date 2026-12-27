import { describe, expect, it } from "vitest";

import {
  hasSaleInDoubt,
  nextPayout,
  payoutPosition,
  seatWaits,
  SELLER_PAYOUT_WAIT_DAYS,
  type UnpaidEntry,
} from "@/lib/commerce/payout-eligibility";
import { LEFT_TO_BUYER } from "@/lib/commerce/refund-terms";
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

describe("a seat in a cohort", () => {
  const now = new Date("2027-03-01T06:00:00Z");
  const days = (n: number) => new Date(now.getTime() + n * 86_400_000);
  type Seat = Parameters<typeof seatWaits>[0];
  const waits = (startsAt: number, until: number | null, more: Partial<Seat> & { cancelled?: number } = {}) =>
    seatWaits(
      {
        terms: { until: until === null ? null : days(until), ...more.terms },
        cohort: { startsAt: days(startsAt), cancelledAt: more.cancelled === undefined ? null : days(more.cancelled) },
        refunds: more.refunds ?? [],
      },
      now,
    );
  const refund = (over: Partial<Seat["refunds"][number]>) => ({
    reason: "COHORT_CANCELLED" as const,
    status: "REJECTED" as const,
    requestedById: null,
    decidedById: null,
    refusalReason: null,
    failureClosedAt: null,
    ...over,
  });

  it("waits until it has started and can't be refunded any more", () => {
    expect(waits(30, -40)).toBe(true);
    expect(waits(-1, 5)).toBe(true);
    expect(waits(-1, 0)).toBe(true);
    expect(waits(-1, -1)).toBe(false);
    expect(waits(-1, null)).toBe(false);
  });

  it("of a cancelled cohort waits until its refund is settled", () => {
    const cancelled = -200;
    expect(waits(-230, null, { cancelled })).toBe(true);
    // An own request from before the cancelling settles nothing: ours follows it.
    expect(waits(-230, null, { cancelled, refunds: [refund({ reason: "WITHIN_WINDOW", decidedById: "s" })] })).toBe(true);
    expect(waits(-230, null, { cancelled, refunds: [refund({ decidedById: "s", refusalReason: "Paid back." })] })).toBe(false);
    expect(waits(-230, null, { cancelled, refunds: [refund({ status: "FAILED", failureClosedAt: days(-1) })] })).toBe(false);
  });

  it("whose finished buyer asked after all is settled by the answer to that", () => {
    const finished = { terms: { until: null, finished: { certificateEnds: true } }, cancelled: -9 };
    const left = [refund({ status: "FAILED", failureClosedAt: days(-3) }), refund({ refusalReason: LEFT_TO_BUYER })];
    for (const answer of [refund({ decidedById: "s" }), refund({ status: "FAILED", failureClosedAt: days(-1) })]) {
      expect(waits(-60, null, { ...finished, refunds: [...left, { ...answer, requestedById: "buyer" }] })).toBe(false);
    }
  });

  it("whose buyer finished waits for their choice for 45 days, also when our request was closed", () => {
    const finished = { terms: { until: null, finished: { certificateEnds: true } } };
    const left = [refund({ status: "FAILED", failureClosedAt: days(-3) }), refund({ refusalReason: LEFT_TO_BUYER })];
    for (const refunds of [[], left]) {
      expect(waits(-60, null, { ...finished, cancelled: -44, refunds })).toBe(true);
      expect(waits(-60, null, { ...finished, cancelled: -45, refunds })).toBe(false);
    }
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
