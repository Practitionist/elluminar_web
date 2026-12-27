import { describe, expect, it, vi } from "vitest";

import { PAYMENTS_UNAVAILABLE, paymentsOff } from "@/lib/commerce/payments-off";

vi.mock("@sentry/nextjs", () => ({ logger: { error: vi.fn() } }));

describe("payments that are not set up", () => {
  it("say so plainly to the buyer and put the detail in the log", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(paymentsOff("the key is unset")).toBe(PAYMENTS_UNAVAILABLE);
    expect(PAYMENTS_UNAVAILABLE).not.toMatch(/\.env|Razorpay|key|configur/i);
    expect(log).toHaveBeenCalledWith("[payments]", "the key is unset");
    log.mockRestore();
  });
});
