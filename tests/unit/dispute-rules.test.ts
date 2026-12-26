import { describe, expect, it } from "vitest";

import {
  DISPUTE_STATUS_BY_EVENT,
  disputeStep,
  isFinalDispute,
  isAllThatWasLeft,
  staffChoices,
} from "@/lib/commerce/dispute-rules";
import { parseRazorpayEvent } from "@/lib/payments/razorpay-event-schema";

const at = (second: number) => new Date(1_800_000_000_000 + second * 1000);
const held = (status: "OPEN" | "UNDER_REVIEW" | "WON" | "LOST" | "CLOSED", second = 10) => ({
  status,
  phase: "chargeback",
  lastEventAt: at(second),
});
const event = (
  status: "OPEN" | "UNDER_REVIEW" | "WON" | "LOST" | "CLOSED",
  second: number | null,
  phase = "chargeback",
) => ({ status, phase, at: second === null ? null : at(second) });

describe("an event on a dispute we hold", () => {
  it("moves an undecided dispute only when it is not older than the last one", () => {
    expect(disputeStep(held("OPEN"), event("UNDER_REVIEW", 20))).toBe("apply");
    // More evidence wanted: Razorpay goes back to open.
    expect(disputeStep(held("UNDER_REVIEW"), event("OPEN", 20))).toBe("apply");
    expect(disputeStep(held("UNDER_REVIEW"), event("OPEN", 5))).toBe("ignore");
  });

  it("decides an undecided dispute whenever the decision arrives", () => {
    for (const status of ["WON", "LOST", "CLOSED"] as const) {
      expect(disputeStep(held("OPEN"), event(status, 5))).toBe("apply");
      expect(disputeStep(held("UNDER_REVIEW"), event(status, null))).toBe("apply");
    }
  });

  it("never moves a decided one, and tells a late event from one that disagrees", () => {
    for (const status of ["WON", "LOST", "CLOSED"] as const) {
      expect(isFinalDispute(status)).toBe(true);
      expect(disputeStep(held(status), event(status, 20))).toBe("ignore");
      expect(disputeStep(held(status), event("OPEN", 5))).toBe("ignore");
      expect(disputeStep(held(status), event("OPEN", null))).toBe("ignore");
      expect(disputeStep(held(status), event("OPEN", 20, "pre_arbitration"))).toBe("contradicts");
    }
    expect(disputeStep(held("WON"), event("LOST", 20))).toBe("contradicts");
    expect(disputeStep(held("WON"), event("LOST", 5))).toBe("ignore");
  });
});

describe("reversing a sale", () => {
  it("needs exactly what was left of the payment, matching what is still sold", () => {
    expect(isAllThatWasLeft(100n, { leftMinor: 100n, soldMinor: 100n })).toBe(true);
    // Held by fulfilment, or a membership: no item was sold.
    expect(isAllThatWasLeft(100n, { leftMinor: 100n, soldMinor: null })).toBe(true);
    expect(isAllThatWasLeft(60n, { leftMinor: 60n, soldMinor: 60n })).toBe(true);
    // A part, paid twice, nothing taken, nothing left, and books that disagree.
    expect(isAllThatWasLeft(60n, { leftMinor: 100n, soldMinor: 100n })).toBe(false);
    expect(isAllThatWasLeft(100n, { leftMinor: 60n, soldMinor: 60n })).toBe(false);
    expect(isAllThatWasLeft(0n, { leftMinor: 100n, soldMinor: 100n })).toBe(false);
    expect(isAllThatWasLeft(0n, { leftMinor: 0n, soldMinor: null })).toBe(false);
    expect(isAllThatWasLeft(100n, { leftMinor: 100n, soldMinor: 40n })).toBe(false);
  });
});

describe("what staff may settle", () => {
  const whole = { leftMinor: 100n, soldMinor: 100n };
  const plain = {
    forLicense: false,
    sameCurrency: true,
    refundBlocker: null,
    providerRefundedMinor: null,
    ourRefundedMinor: 0n,
  };
  const taken = (amountMinor: bigint, amountDeductedMinor: bigint) => ({
    amountMinor,
    amountDeductedMinor,
  });

  it("is either finding when the whole payment is disputed and nothing was reported taken", () => {
    expect(staffChoices(taken(100n, 0n), whole, plain)).toEqual({ kept: null, returned: null });
  });

  it("is not that the money was kept when Razorpay reported it as taken", () => {
    expect(staffChoices(taken(100n, 100n), whole, plain)).toEqual({
      kept: expect.any(String),
      returned: null,
    });
  });

  it("is neither for a part of a payment that was taken", () => {
    for (const dispute of [taken(60n, 60n), taken(100n, 60n)]) {
      const { kept, returned } = staffChoices(dispute, whole, plain);
      expect(kept).not.toBeNull();
      expect(returned).toContain("developer");
    }
  });

  it("is not a reversal for a licence, another currency, or while a refund is on its way", () => {
    expect(staffChoices(taken(100n, 0n), whole, { ...plain, forLicense: true }).returned).toContain(
      "licence",
    );
    expect(
      staffChoices(taken(100n, 0n), whole, { ...plain, sameCurrency: false }).returned,
    ).toContain("developer");
    expect(
      staffChoices(taken(100n, 0n), whole, { ...plain, refundBlocker: "on its way" }).returned,
    ).toContain("on its way");
  });

  it("is not that the money was kept when Razorpay shows more refunded than our books", () => {
    const kept = (providerRefundedMinor: bigint | null, ourRefundedMinor: bigint) =>
      staffChoices(taken(100n, 0n), whole, { ...plain, providerRefundedMinor, ourRefundedMinor })
        .kept;
    expect(kept(100n, 0n)).toContain("more refunded");
    expect(kept(41n, 40n)).toContain("more refunded");
    expect(kept(40n, 40n)).toBeNull();
    expect(kept(null, 0n)).toBeNull();
  });
});

describe("the dispute payload", () => {
  it("is read as Razorpay documents it, and covers its six events", () => {
    expect(Object.keys(DISPUTE_STATUS_BY_EVENT)).toHaveLength(6);
    const parsed = parseRazorpayEvent({
      event: "payment.dispute.created",
      created_at: 1_800_000_000,
      payload: {
        payment: { entity: { id: "pay_1", amount: 39_000, currency: "INR" } },
        dispute: {
          entity: {
            id: "disp_1",
            payment_id: "pay_1",
            amount: 39_000,
            currency: "INR",
            amount_deducted: 0,
            reason_code: "goods_not_received",
            respond_by: 1_800_100_000,
            status: "open",
            phase: "chargeback",
            evidence: { summary: null },
          },
        },
      },
    });
    expect(parsed.ok && parsed.payload.payload?.dispute?.entity?.respond_by).toBe(1_800_100_000);
    expect(parsed.ok && parsed.payload.created_at).toBe(1_800_000_000);
  });

  it("does not refuse other events over an odd event time", () => {
    const parsed = parseRazorpayEvent({ event: "order.paid", created_at: "yesterday" });
    expect(parsed).toMatchObject({ ok: true, payload: { event: "order.paid" } });
  });
});
