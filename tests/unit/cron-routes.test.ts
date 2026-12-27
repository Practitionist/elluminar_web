import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const order = vi.hoisted(() => [] as string[]);
const db = vi.hoisted(() => {
  const table = (name: string) => ({
    updateMany: vi.fn(async () => (order.push(`${name}.updateMany`), { count: 1 })),
    deleteMany: vi.fn(async () => (order.push(`${name}.deleteMany`), { count: 1 })),
    count: vi.fn(async () => 0),
    findMany: vi.fn(async (): Promise<Array<{ id: string }>> => []),
    create: vi.fn(),
  });
  const tables = {
    cart: table("cart"),
    order: table("order"),
    license: table("license"),
    enrollment: table("enrollment"),
    enrollmentGrant: table("enrollmentGrant"),
    auditRequestContext: table("auditRequestContext"),
    webhookEvent: table("webhookEvent"),
    reportExport: table("reportExport"),
    subscription: table("subscription"),
    auditLog: table("auditLog"),
    projectRun: table("projectRun"),
    projectReview: table("projectReview"),
    outboxEmail: table("outboxEmail"),
    browserMessage: table("browserMessage"),
    quizAttempt: table("quizAttempt"),
    complaint: table("complaint"),
    proforma: table("proforma"),
    portfolioHeldAddress: table("portfolioHeldAddress"),
    liveSession: table("liveSession"),
    notification: table("notification"),
    mediaAsset: table("mediaAsset"),
    productInterest: table("productInterest"),
    productReview: table("productReview"),
    productReviewVersion: table("productReviewVersion"),
  };
  return {
    ...tables,
    $transaction: vi.fn(async (run: (tx: typeof tables) => Promise<unknown>) => run(tables)),
  };
});
const sentry = vi.hoisted(() => ({
  captureException: vi.fn(),
  checkIns: [] as Array<{ name: string; status: string; config: Record<string, unknown> }>,
}));
const steps = vi.hoisted(() => ({
  grantPeriodCredits: vi.fn(),
  endLicensedAccess: vi.fn(async () => ({ grantsRevoked: 2, runsWithdrawn: 1 })),
  events: vi.fn(async () => ({})),
  refunds: vi.fn(async () => ({})),
  orders: vi.fn(async () => ({})),
  reminders: vi.fn(async () => ({})),
  videos: vi.fn(async () => ({})),
}));

vi.mock("@/env", () => ({ env: { CRON_SECRET: "s3cret" } }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/commerce/subscriptions", () => ({ grantPeriodCredits: steps.grantPeriodCredits }));
vi.mock("@/lib/enterprise/licensed-access", () => ({ endLicensedAccess: steps.endLicensedAccess }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/commerce/razorpay-events", () => ({ retryFailedRazorpayEvents: steps.events }));
vi.mock("@/lib/commerce/disputes", () => ({
  sweepDisputes: async () => ({}),
  remindAboutDisputes: async () => ({}),
}));
vi.mock("@/lib/commerce/cohort-refunds", () => ({ requestCohortRefunds: async () => ({}) }));
vi.mock("@/lib/commerce/turnover", () => ({ remindAboutGstLimit: async () => ({}) }));
vi.mock("@/lib/privacy/erase", () => ({ runErasures: async () => ({}) }));
vi.mock("@/lib/staff-work", () => ({ tellStaffWhatWaits: async () => ({}) }));
vi.mock("@/lib/commerce/refunds", () => ({ sweepStuckRefunds: steps.refunds }));
vi.mock("@/lib/reminders", () => ({
  sweepReminders: steps.reminders,
  sweepBrowserMessages: async () => ({}),
}));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/video/jobs", () => ({
  sweepVideos: steps.videos,
  clearUnusedVideos: async () => ({}),
  remindAboutVideoMinutes: async () => ({}),
}));
vi.mock("@/lib/commerce/reconcile", () => ({ reconcileUnpaidOrders: steps.orders }));
vi.mock("@sentry/nextjs", () => ({
  captureException: sentry.captureException,
  withMonitor: async (name: string, fn: () => Promise<unknown>, config: Record<string, unknown>) => {
    try {
      const value = await fn();
      sentry.checkIns.push({ name, status: "ok", config });
      return value;
    } catch (err) {
      sentry.checkIns.push({ name, status: "error", config });
      throw err;
    }
  },
}));

import * as maintenanceRoute from "@/app/api/cron/maintenance/route";
import * as sweepRoute from "@/app/api/cron/sweep/route";
import { dailySteps } from "@/lib/maintenance";
import { SWEEP_STEPS } from "@/lib/sweep";
import { FUNCTION_SECONDS, RUN_SECONDS, runSteps, secondsOf } from "@/lib/timed-steps";
import { config as vercel } from "../../vercel";

const { GET: maintenance } = maintenanceRoute;
const { GET: sweep } = sweepRoute;
const request = (secret = "s3cret") =>
  new NextRequest("http://localhost/api/cron", { headers: { authorization: `Bearer ${secret}` } });

const subscriptions = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: String(from + i).padStart(5, "0") }));

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  sentry.checkIns.length = 0;
  steps.grantPeriodCredits.mockResolvedValue(undefined);
  steps.refunds.mockResolvedValue({});
});

describe("both cron routes", () => {
  it("refuse a caller without the secret and check in nowhere", async () => {
    expect((await maintenance(request("wrong"))).status).toBe(401);
    expect((await sweep(request("wrong"))).status).toBe(401);
    expect(sentry.checkIns).toEqual([]);
  });

  it("report to a monitor on the schedule Vercel runs them at", async () => {
    await maintenance(request());
    await sweep(request());
    for (const { name, status, config } of sentry.checkIns) {
      expect(status).toBe("ok");
      const declared = (vercel.schedules as Record<string, { schedule: string }>)[name]!;
      expect(config.schedule).toEqual({ type: "crontab", value: declared.schedule });
      // Hobby starts a run up to 15 minutes late.
      expect(config.checkinMargin).toBeGreaterThan(15);
    }
    expect(sentry.checkIns.map((c) => c.name)).toEqual(["daily-maintenance", "money-sweep"]);
  });
});

describe("the sweep", () => {
  it("runs the other steps when one fails, and checks in as an error", async () => {
    steps.refunds.mockRejectedValue(new Error("db"));
    const response = await sweep(request());
    expect(response.status).toBe(500);
    expect(steps.orders).toHaveBeenCalled();
    expect(sentry.checkIns[0]!.status).toBe("error");
  });

  it("sends the reminders before anything that asks the payment provider", async () => {
    await sweep(request());
    const reminders = steps.reminders.mock.invocationCallOrder[0]!;
    for (const money of [steps.events, steps.refunds, steps.orders]) {
      expect(money.mock.invocationCallOrder[0]!).toBeGreaterThan(reminders);
    }
  });
});

describe("the time of a run", () => {
  afterEach(() => void vi.useRealTimers());

  it.each([
    ["sweep", SWEEP_STEPS, sweepRoute.maxDuration],
    ["daily job", dailySteps(new Date()), maintenanceRoute.maxDuration],
  ])("the limits of all steps of the %s fit into what the function has", (_, all, maxDuration) => {
    expect(maxDuration).toBe(FUNCTION_SECONDS);
    expect(RUN_SECONDS).toBeLessThan(FUNCTION_SECONDS);
    expect(secondsOf(all)).toBeLessThanOrEqual(RUN_SECONDS);
    for (const [name, { begins, ends }] of Object.entries(all)) {
      expect(Math.min(begins, ends), name).toBeGreaterThan(0);
    }
  });

  it("a payment provider that never answers stops neither the reminders nor the other steps", async () => {
    vi.useFakeTimers();
    const startedAt = Date.now();
    const never = () => new Promise<never>(() => undefined);
    for (const step of [steps.events, steps.refunds, steps.orders]) step.mockImplementationOnce(never);
    const running = sweep(request());
    await vi.advanceTimersByTimeAsync(0);
    expect(steps.reminders).toHaveBeenCalledTimes(1);
    expect(steps.videos).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(RUN_SECONDS * 1_000);
    const response = await running;
    expect(steps.videos).toHaveBeenCalledTimes(1);
    expect((await response.json()).failedSteps).toEqual(["webhookEvents", "refunds", "unpaidOrders"]);
    expect(Date.now() - startedAt).toBeLessThanOrEqual(RUN_SECONDS * 1_000);
  });

  it("each step learns when to stop, and gets what the ones before it left over", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const startedAt = Date.now();
    const untils: number[] = [];
    const step = (begins: number, takes: number) => ({
      begins,
      ends: 5,
      run: async (until: number) => {
        untils.push((until - Date.now()) / 1_000);
        vi.setSystemTime(Date.now() + takes * 1_000);
        return {};
      },
    });
    const { cutShort, failedSteps } = await runSteps({ quick: step(10, 1), slow: step(20, 254), last: step(15, 1) }, "test");
    // 280 less what is kept for the later ones, and less its own last thing.
    expect(untils).toEqual([280 - 45 - 5, 280 - 20 - 5 - 1, 280 - 5 - 255]);
    expect(cutShort).toEqual(["slow"]);
    expect(failedSteps).toEqual([]);
    expect(Date.now() - startedAt).toBeLessThanOrEqual(RUN_SECONDS * 1_000);
  });
});

describe("daily maintenance", () => {
  it("does the bulk updates before anything row by row", async () => {
    db.subscription.findMany.mockResolvedValueOnce(subscriptions(0, 1));
    steps.grantPeriodCredits.mockImplementation(async () => void order.push("credit"));
    await maintenance(request());
    expect(order.at(-1)).toBe("credit");
    expect(order.slice(0, -1).sort()).toEqual([
      "auditRequestContext.deleteMany",
      "browserMessage.deleteMany",
      "cart.updateMany",
      "complaint.deleteMany",
      "enrollmentGrant.updateMany",
      "mediaAsset.updateMany",
      "mediaAsset.updateMany",
      "notification.deleteMany",
      "order.updateMany",
      "outboxEmail.deleteMany",
      "portfolioHeldAddress.deleteMany",
      "productInterest.deleteMany",
      "productReview.deleteMany",
      "productReviewVersion.deleteMany",
      "reportExport.updateMany",
    ]);
  });

  it("ends what each expired licence paid for, and one that fails does not stop the rest", async () => {
    db.license.findMany.mockResolvedValueOnce([{ id: "a" }, { id: "b" }, { id: "c" }]);
    db.license.updateMany.mockResolvedValueOnce({ count: 0 }); // "a" was cancelled meanwhile
    steps.endLicensedAccess.mockRejectedValueOnce(new Error("lock timeout"));
    const { results } = await (await maintenance(request())).json();
    expect(steps.endLicensedAccess.mock.calls.map((call: unknown[]) => call[1])).toEqual([
      { licenseId: "b" },
      { licenseId: "c" },
    ]);
    expect(results).toMatchObject({
      licensesExpired: 1,
      licensesFailed: 1,
      licensedGrantsRevoked: 2,
      licensedRunsWithdrawn: 1,
    });
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it("carries on past a subscription that fails, in batches, with one report", async () => {
    db.subscription.findMany
      .mockResolvedValueOnce(subscriptions(0, 200))
      .mockResolvedValueOnce(subscriptions(200, 3));
    steps.grantPeriodCredits.mockImplementation(async (id: string) => {
      if (id === "00000" || id === "00001") throw new Error("bad row");
    });
    const response = await maintenance(request());
    expect(response.status).toBe(200);
    expect((await response.json()).results).toMatchObject({ creditsRefreshed: 201, creditsFailed: 2 });
    expect(db.subscription.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ take: 200, where: expect.objectContaining({ id: { gt: "00199" } }) }),
    );
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it("runs every other step when one fails, and says which", async () => {
    db.cart.updateMany.mockRejectedValueOnce(new Error("lock timeout"));
    const response = await maintenance(request());
    expect(response.status).toBe(500);
    expect((await response.json()).failedSteps).toEqual(["staleCarts"]);
    expect(db.order.updateMany).toHaveBeenCalled();
    expect(db.subscription.findMany).toHaveBeenCalled();
    expect(sentry.checkIns[0]!.status).toBe("error");
  });
});
