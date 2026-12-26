import { beforeEach, describe, expect, it, vi } from "vitest";

import { Prisma } from "@/generated/prisma/client";

/**
 * One live subscription per user is a partial unique index on
 * subscriptions(user_id). A second mandate the user authorised (two tabs) is
 * refused by it on activation; these cover what happens then: the duplicate is
 * cancelled at the provider outside any transaction, and a person is alerted.
 */

const mocks = vi.hoisted(() => ({
  db: {
    subscription: { findFirst: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
    $transaction: vi.fn(async () => undefined),
  },
  cancel: vi.fn(),
  captureMessage: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: mocks.db }));
vi.mock("@/lib/payments/razorpay", () => ({ cancelRazorpaySubscription: mocks.cancel }));
vi.mock("@/lib/payments", () => ({ toPaymentMethod: () => undefined }));
vi.mock("@/lib/commerce/pricing", () => ({ getGstRateBps: async () => 1800 }));
vi.mock("@/lib/commerce/ledger", () => ({ postLedgerTransaction: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({
  captureMessage: mocks.captureMessage,
  captureException: vi.fn(),
  logger: { info: vi.fn() },
}));

const { handleRazorpaySubscriptionEvent, moveToLiveStatus } =
  await import("@/lib/commerce/subscriptions");

/** What @prisma/adapter-pg reports for the partial unique on user_id. */
const secondLive = () =>
  new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "7.8.0",
    meta: {
      driverAdapterError: {
        cause: { kind: "UniqueConstraintViolation", constraint: { fields: ["user_id"] } },
      },
    },
  });

const duplicate = {
  id: "sub-dup",
  userId: "user-1",
  provider: "RAZORPAY",
  mode: "TEST",
  providerSubRef: "sub_dup",
  status: "INCOMPLETE",
};

const event = (status?: string) => ({
  payload: {
    subscription: { entity: { id: "sub_dup", status, current_start: 1, current_end: 2 } },
    payment: { entity: { id: "pay_1", amount: 49_900, method: "card" } },
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.subscription.findFirst.mockResolvedValue(duplicate);
  mocks.db.subscription.updateMany
    .mockRejectedValueOnce(secondLive())
    .mockResolvedValue({ count: 1 });
});

describe("activating a second live subscription", () => {
  it("subscription.activated cancels the duplicate at the provider and alerts", async () => {
    await handleRazorpaySubscriptionEvent("subscription.activated", event(), "TEST");

    expect(mocks.db.subscription.updateMany).toHaveBeenLastCalledWith({
      where: { id: "sub-dup", status: "INCOMPLETE" },
      data: expect.objectContaining({ status: "CANCELLED" }),
    });
    expect(mocks.cancel).toHaveBeenCalledWith("sub_dup", false);
    expect(mocks.captureMessage).toHaveBeenCalledWith(
      "second live subscription refused — duplicate cancelled",
      expect.objectContaining({
        level: "error",
        extra: expect.objectContaining({ subscriptionId: "sub-dup", providerCancelled: true }),
      }),
    );
    // No credits for a subscription that never went live.
    expect(mocks.db.subscription.findUnique).not.toHaveBeenCalled();
  });

  it("subscription.charged still records the money when the provider cancel fails", async () => {
    mocks.cancel.mockRejectedValueOnce(new Error("timeout"));
    await handleRazorpaySubscriptionEvent("subscription.charged", event("active"), "TEST");

    expect(mocks.captureMessage).toHaveBeenCalledWith(
      "second live subscription refused — duplicate cancelled",
      expect.objectContaining({
        extra: expect.objectContaining({
          providerCancelled: false,
          providerError: "timeout",
          providerPaymentRef: "pay_1",
        }),
      }),
    );
    expect(mocks.db.$transaction).toHaveBeenCalledTimes(1);
    expect(mocks.db.subscription.findUnique).not.toHaveBeenCalled();
  });

  it("a status event into a live status (halted → PAST_DUE) is handled the same way", async () => {
    await handleRazorpaySubscriptionEvent("subscription.halted", event("halted"), "TEST");
    expect(mocks.cancel).toHaveBeenCalledWith("sub_dup", false);
  });

  it("leaves a subscription of the other provider account alone", async () => {
    expect(await handleRazorpaySubscriptionEvent("subscription.charged", event(), "LIVE")).toBe(
      "mode-mismatch",
    );
    expect(mocks.db.subscription.updateMany).not.toHaveBeenCalled();
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("moveToLiveStatus reports the duplicate and rethrows anything else", async () => {
    mocks.db.subscription.updateMany.mockReset();
    mocks.db.subscription.updateMany
      .mockRejectedValueOnce(secondLive())
      .mockRejectedValueOnce(new Error("connection reset"))
      .mockResolvedValueOnce({ count: 0 });
    const where = { status: "INCOMPLETE" as const };
    await expect(moveToLiveStatus({ id: "s" }, where, { status: "ACTIVE" })).resolves.toBe(
      "duplicate",
    );
    await expect(moveToLiveStatus({ id: "s" }, where, { status: "ACTIVE" })).rejects.toThrow(
      "connection reset",
    );
    await expect(moveToLiveStatus({ id: "s" }, where, { status: "ACTIVE" })).resolves.toBe(0);
  });
});
