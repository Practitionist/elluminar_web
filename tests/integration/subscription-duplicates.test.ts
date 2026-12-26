import * as Sentry from "@sentry/nextjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { confirmSubscription, subscribeToPlan } from "@/actions/subscribe";
import { handleRazorpaySubscriptionEvent } from "@/lib/commerce/subscriptions";
import { db } from "@/lib/db";

import { createUser, type TestUser } from "./support/fixtures";
import { actAs } from "./support/session";

/**
 * One live subscription per user (`subscriptions_one_live_per_user_key`). Two
 * tabs can each authorise a mandate; the second to go live is refused by the
 * index, cancelled at Razorpay and alerted on, never left billing twice.
 */

const razorpay = vi.hoisted(() => ({
  cancelRazorpaySubscription: vi.fn(async () => undefined),
  fetchRazorpaySubscription: vi.fn(async () => ({
    status: "active",
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
  })),
  verifyRazorpaySubscriptionSignature: vi.fn(() => true),
  createRazorpaySubscription: vi.fn(async ({ razorpayPlanId }: { razorpayPlanId: string }) => ({
    // Razorpay never gives two mandates the same id, and the database relies on that.
    providerSubRef: `sub_on_${razorpayPlanId}_${crypto.randomUUID()}`,
    clientPayload: {},
  })),
  ensureRazorpayPlan: vi.fn(async ({ amountMinor }: { amountMinor: bigint }) => `plan_${amountMinor}`),
  // The fake plan's id carries what it charges.
  fetchRazorpayPlanAmount: vi.fn(async (id: string) => ({
    amountMinor: BigInt(id.replace("plan_", "")),
    currency: "INR",
  })),
}));
vi.mock("@/lib/payments/razorpay", () => ({
  ...razorpay,
  razorpayProvider: { isConfigured: () => true },
  razorpayMode: () => "TEST",
}));

beforeEach(() => vi.clearAllMocks());

async function twoMandates(user: TestUser) {
  const plan = await db.subscriptionPlan.create({
    data: { code: `PLUS-${Math.random().toString(36).slice(2, 8)}`, name: "Plus" },
  });
  const sub = (providerSubRef: string, status: "ACTIVE" | "INCOMPLETE") =>
    db.subscription.create({
      data: { userId: user.id, planId: plan.id, mode: "TEST", providerSubRef, status },
    });
  return {
    live: await sub(`sub_live_${user.id}`, "ACTIVE"),
    dup: await sub(`sub_dup_${user.id}`, "INCOMPLETE"),
  };
}

function expectDuplicateCancelled(dupId: string, providerSubRef: string) {
  expect(razorpay.cancelRazorpaySubscription).toHaveBeenCalledWith(providerSubRef, false);
  expect(Sentry.captureMessage).toHaveBeenCalledWith(
    "second live subscription refused — duplicate cancelled",
    expect.objectContaining({ extra: expect.objectContaining({ subscriptionId: dupId }) }),
  );
}

describe("a second live subscription", () => {
  it("the activated webhook cancels the duplicate and leaves the live one alone", async () => {
    const user = await createUser();
    const { live, dup } = await twoMandates(user);

    await handleRazorpaySubscriptionEvent(
      "subscription.activated",
      {
        payload: {
          subscription: { entity: { id: dup.providerSubRef!, current_start: 1, current_end: 2 } },
        },
      },
      "TEST",
    );

    expect((await db.subscription.findUniqueOrThrow({ where: { id: dup.id } })).status).toBe(
      "CANCELLED",
    );
    expect((await db.subscription.findUniqueOrThrow({ where: { id: live.id } })).status).toBe(
      "ACTIVE",
    );
    expectDuplicateCancelled(dup.id, dup.providerSubRef!);
  });

  it("the charged webhook records the money on the duplicate and cancels it", async () => {
    const user = await createUser();
    const { dup } = await twoMandates(user);

    await handleRazorpaySubscriptionEvent(
      "subscription.charged",
      {
        payload: {
          subscription: { entity: { id: dup.providerSubRef!, status: "active" } },
          payment: { entity: { id: "pay_dup_1", amount: 49_900, method: "card" } },
        },
      },
      "TEST",
    );

    expect((await db.subscription.findUniqueOrThrow({ where: { id: dup.id } })).status).toBe(
      "CANCELLED",
    );
    expect(await db.payment.count({ where: { subscriptionId: dup.id, status: "CAPTURED" } })).toBe(
      1,
    );
    expectDuplicateCancelled(dup.id, dup.providerSubRef!);
  });

  it("the browser confirmation refuses the duplicate with a message", async () => {
    const user = await createUser();
    const { dup } = await twoMandates(user);

    actAs(user);
    const result = await confirmSubscription({
      providerPaymentRef: "pay_x",
      providerSubRef: dup.providerSubRef!,
      signature: "sig",
    });
    expect(result?.serverError).toContain("already have an active membership");
    expect((await db.subscription.findUniqueOrThrow({ where: { id: dup.id } })).status).toBe(
      "CANCELLED",
    );
    expectDuplicateCancelled(dup.id, dup.providerSubRef!);
  });

  it("a checkout started minutes ago blocks starting another", async () => {
    const user = await createUser();
    const plan = await db.subscriptionPlan.create({
      data: { code: `PRO-${Math.random().toString(36).slice(2, 8)}`, name: "Pro" },
    });
    await db.subscription.create({
      data: {
        userId: user.id,
        planId: plan.id,
        mode: "TEST",
        providerSubRef: "sub_pending",
        status: "INCOMPLETE",
      },
    });

    actAs(user);
    const result = await subscribeToPlan({ planCode: plan.code, interval: "MONTHLY" });
    expect(result?.serverError).toContain("already in progress");
  });
});

describe("what a subscription charges and when it opens", () => {
  it("a changed price gets its own Razorpay plan; an unchanged one is reused", async () => {
    const plan = await db.subscriptionPlan.create({
      data: {
        code: "PLUS",
        name: "Plus",
        prices: {
          create: { itemType: "PLAN", interval: "MONTHLY", amountMinor: 50_000n },
        },
      },
    });
    const subscribe = async () => {
      actAs(await createUser());
      const result = await subscribeToPlan({ planCode: plan.code, interval: "MONTHLY" });
      expect(result?.serverError).toBeUndefined();
      const calls = razorpay.createRazorpaySubscription.mock.calls;
      return calls[calls.length - 1]![0].razorpayPlanId;
    };
    expect(await subscribe()).toBe("plan_50000");
    expect(await subscribe()).toBe("plan_50000");
    expect(razorpay.ensureRazorpayPlan).toHaveBeenCalledTimes(1);

    await db.price.updateMany({ data: { amountMinor: 70_000n } });
    expect(await subscribe()).toBe("plan_70000");
    expect(await db.planProviderRef.findMany()).toEqual([
      expect.objectContaining({ providerPlanRef: "plan_70000" }),
    ]);
  });

  it("an authorised mandate opens nothing until the first charge", async () => {
    const user = await createUser();
    const { live, dup } = await twoMandates(user);
    await db.subscription.delete({ where: { id: live.id } });
    const confirm = () => {
      actAs(user);
      return confirmSubscription({
        providerPaymentRef: "pay_x",
        providerSubRef: dup.providerSubRef!,
        signature: "sig",
      });
    };
    const statusOf = async () =>
      (await db.subscription.findUniqueOrThrow({ where: { id: dup.id } })).status;
    razorpay.fetchRazorpaySubscription.mockResolvedValueOnce({
      status: "authenticated",
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
    });
    expect((await confirm())?.data?.status).toBe("pending");
    expect(await statusOf()).toBe("INCOMPLETE");
    expect((await confirm())?.data?.status).toBe("confirmed");
    expect(await statusOf()).toBe("ACTIVE");
  });
});
