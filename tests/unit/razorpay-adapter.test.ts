import { describe, expect, it } from "vitest";

import { razorpayMode, refundFailureVerdict } from "@/lib/payments/razorpay";

const error = (description: string) => ({ error: { code: "BAD_REQUEST_ERROR", description } });

describe("refundFailureVerdict", () => {
  it("treats a 409 for a request still in progress as unknown", () => {
    expect(
      refundFailureVerdict(
        409,
        error("Another request with the same idempotency key is still in progress."),
      ).kind,
    ).toBe("unknown");
  });

  it("treats a 409 for a different request already processed as a refusal to look into", () => {
    expect(
      refundFailureVerdict(
        409,
        error("Different request with the same idempotency key has already been processed."),
      ),
    ).toEqual({
      kind: "rejected",
      message: "Different request with the same idempotency key has already been processed.",
      reason: "idempotency-key-reused",
    });
  });

  it("keeps any other 409, a 429 and a 5xx unknown", () => {
    expect(refundFailureVerdict(409, null).kind).toBe("unknown");
    expect(refundFailureVerdict(429, error("Too many requests")).kind).toBe("unknown");
    expect(refundFailureVerdict(502, null).kind).toBe("unknown");
  });

  it("treats other 4xx as a definite refusal, with Razorpay's words", () => {
    expect(refundFailureVerdict(400, error("The payment has been fully refunded already"))).toEqual(
      {
        kind: "rejected",
        message: "The payment has been fully refunded already",
      },
    );
  });
});

describe("Razorpay key mode", () => {
  it("derives the plan-ref mode from the key id prefix", () => {
    expect(razorpayMode("rzp_test_abc123")).toBe("TEST");
    expect(razorpayMode("rzp_live_abc123")).toBe("LIVE");
    expect(razorpayMode(undefined)).toBeNull();
    expect(razorpayMode("rzp_abc")).toBeNull();
  });
});
