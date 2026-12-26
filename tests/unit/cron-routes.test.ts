import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const order = vi.hoisted(() => [] as string[]);
const db = vi.hoisted(() => {
  const table = (name: string) => ({
    updateMany: vi.fn(async () => (order.push(`${name}.updateMany`), { count: 1 })),
    count: vi.fn(async () => 0),
    findMany: vi.fn(async (): Promise<Array<{ id: string }>> => []),
    create: vi.fn(),
  });
  return {
    cart: table("cart"),
    order: table("order"),
    orgLicense: table("orgLicense"),
    enrollment: table("enrollment"),
    webhookEvent: table("webhookEvent"),
    reportExport: table("reportExport"),
    subscription: table("subscription"),
    auditLog: table("auditLog"),
  };
});
const sentry = vi.hoisted(() => ({
  captureException: vi.fn(),
  checkIns: [] as Array<{ name: string; status: string; config: Record<string, unknown> }>,
}));
const steps = vi.hoisted(() => ({
  grantPeriodCredits: vi.fn(),
  events: vi.fn(async () => ({})),
  refunds: vi.fn(async () => ({})),
  orders: vi.fn(async () => ({})),
}));

vi.mock("@/env", () => ({ env: { CRON_SECRET: "s3cret" } }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/commerce/subscriptions", () => ({ grantPeriodCredits: steps.grantPeriodCredits }));
vi.mock("@/lib/commerce/razorpay-events", () => ({ retryFailedRazorpayEvents: steps.events }));
vi.mock("@/lib/commerce/refunds", () => ({ sweepStuckRefunds: steps.refunds }));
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

import { GET as maintenance } from "@/app/api/cron/maintenance/route";
import { GET as sweep } from "@/app/api/cron/sweep/route";
import { config as vercel } from "../../vercel";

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
});

describe("daily maintenance", () => {
  it("does the bulk updates before anything row by row", async () => {
    db.subscription.findMany.mockResolvedValueOnce(subscriptions(0, 1));
    steps.grantPeriodCredits.mockImplementation(async () => void order.push("credit"));
    await maintenance(request());
    expect(order.at(-1)).toBe("credit");
    expect(order.filter((step) => step.endsWith("updateMany"))).toHaveLength(6);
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
