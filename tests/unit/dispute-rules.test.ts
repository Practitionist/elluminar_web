import { describe, expect, it } from "vitest";

import {
  DISPUTE_STATUS_BY_EVENT,
  disputeStep,
  isFinalDispute,
  tookWhatWasLeft,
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

describe("a lost dispute", () => {
  const paidMinor = 100_000n;
  it("reverses the sale only when the bank took exactly what was left", () => {
    expect(tookWhatWasLeft({ paidMinor, alreadyReturnedMinor: 0n, deductedMinor: 100_000n })).toBe(
      true,
    );
    expect(
      tookWhatWasLeft({ paidMinor, alreadyReturnedMinor: 40_000n, deductedMinor: 60_000n }),
    ).toBe(true);
    // Partial, paid twice, fully refunded before, and nothing taken.
    expect(tookWhatWasLeft({ paidMinor, alreadyReturnedMinor: 0n, deductedMinor: 60_000n })).toBe(
      false,
    );
    expect(
      tookWhatWasLeft({ paidMinor, alreadyReturnedMinor: 40_000n, deductedMinor: 100_000n }),
    ).toBe(false);
    expect(tookWhatWasLeft({ paidMinor, alreadyReturnedMinor: 100_000n, deductedMinor: 0n })).toBe(
      false,
    );
    expect(tookWhatWasLeft({ paidMinor, alreadyReturnedMinor: 0n, deductedMinor: 0n })).toBe(false);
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
