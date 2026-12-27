import { describe, expect, it } from "vitest";

import { parseRazorpayEvent } from "@/lib/payments/razorpay-event-schema";

describe("parseRazorpayEvent", () => {
  it("accepts an order.paid event as Razorpay sends it, keeping unknown fields", () => {
    const parsed = parseRazorpayEvent({
      entity: "event",
      account_id: "acc_1",
      event: "order.paid",
      contains: ["payment", "order"],
      payload: {
        payment: {
          entity: {
            id: "pay_1",
            order_id: "order_1",
            amount: 99900,
            currency: "INR",
            method: "upi",
            status: "captured",
          },
        },
        order: { entity: { id: "order_1", amount_paid: 99900, currency: "INR", status: "paid" } },
      },
      created_at: 1_700_000_000,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payload.payload?.order?.entity?.amount_paid).toBe(99900);
    expect((parsed.payload.payload?.payment?.entity as { status?: string }).status).toBe(
      "captured",
    );
  });

  it("accepts a refund whose empty notes arrive as an array, and a payment with no order", () => {
    expect(
      parseRazorpayEvent({
        event: "refund.processed",
        payload: { refund: { entity: { id: "rfnd_1", payment_id: "pay_1", notes: [] } } },
      }).ok,
    ).toBe(true);
    expect(
      parseRazorpayEvent({
        event: "payment.captured",
        payload: {
          payment: { entity: { id: "pay_1", order_id: null, amount: 100, currency: "INR" } },
        },
      }).ok,
    ).toBe(true);
  });

  it("reads why a payment failed, and lets a malformed reason through as none", () => {
    const failed = (error: object) => {
      const parsed = parseRazorpayEvent({
        event: "payment.failed",
        payload: { payment: { entity: { id: "pay_1", order_id: "order_1", ...error } } },
      });
      return parsed.ok ? parsed.payload.payload?.payment?.entity : null;
    };
    expect(failed({ error_code: "BAD_REQUEST_ERROR", error_description: "Declined" })).toMatchObject({
      error_code: "BAD_REQUEST_ERROR",
      error_description: "Declined",
    });
    expect(failed({ error_code: 7 })).toMatchObject({ order_id: "order_1", error_code: undefined });
  });

  it("accepts subscription periods Razorpay leaves null", () => {
    expect(
      parseRazorpayEvent({
        event: "subscription.authenticated",
        payload: {
          subscription: { entity: { id: "sub_1", current_start: null, current_end: null } },
        },
      }).ok,
    ).toBe(true);
  });

  it("accepts an event type it has no handler for — that is the processor's call", () => {
    expect(parseRazorpayEvent({ event: "payout.processed", payload: {} }).ok).toBe(true);
  });

  it("refuses an amount of the wrong type, with a reason naming the field", () => {
    const parsed = parseRazorpayEvent({
      event: "order.paid",
      payload: { order: { entity: { id: "order_1", amount_paid: "99900", currency: "INR" } } },
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.reason).toContain("payload.order.entity.amount_paid");
  });

  it("refuses a fractional or negative amount", () => {
    for (const amount of [999.5, -1]) {
      expect(
        parseRazorpayEvent({
          event: "payment.captured",
          payload: { payment: { entity: { id: "pay_1", amount, currency: "INR" } } },
        }).ok,
      ).toBe(false);
    }
  });

  it("refuses a body with no event name, or that is not an object", () => {
    expect(parseRazorpayEvent({ payload: {} }).ok).toBe(false);
    expect(parseRazorpayEvent({ event: "" }).ok).toBe(false);
    expect(parseRazorpayEvent([1, 2]).ok).toBe(false);
    expect(parseRazorpayEvent("order.paid").ok).toBe(false);
    expect(parseRazorpayEvent(null).ok).toBe(false);
  });
});
