import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Runs the real sweeps for simulated days over a tiny in-memory stand-in for the two tables. */

type Payment = {
  id: string;
  status: string;
  updatedAt: Date;
  providerOrderRef: string;
  orderId: string;
  expiresAt: Date;
};
type Refund = { id: string; status: string; updatedAt: Date; decidedAt: Date };
type Range = { gt?: Date; lte?: Date; lt?: Date };
type Band = { updatedAt: Range; order: { expiresAt: Range } };
type Claim = { where: { id: string; status: string; updatedAt: Date }; data: { updatedAt: Date } };

const tables = vi.hoisted(() => ({ payments: [] as unknown[], refunds: [] as unknown[] }));
const payments = tables.payments as Payment[];
const refunds = tables.refunds as Refund[];

const db = vi.hoisted(() => ({
  payment: { findMany: vi.fn(), updateMany: vi.fn() },
  refund: { findMany: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
}));
const provider = vi.hoisted(() => ({
  kind: "RAZORPAY",
  isConfigured: () => true,
  mode: () => "TEST",
  fetchOrder: vi.fn(),
  findCapturedPayment: vi.fn(),
}));
const fulfill = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/payments", () => ({ getPaymentProvider: () => provider }));
vi.mock("@/lib/commerce/fulfillment", () => ({
  fulfillCapturedPayment: fulfill,
  PaymentMismatchError: class extends Error {},
}));
vi.mock("@/lib/commerce/ledger", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

import { reconcileUnpaidOrders } from "@/lib/commerce/reconcile";
import { sweepStuckRefunds } from "@/lib/commerce/refunds";

const MIN = 60_000;
const inRange = (value: Date, range: Range) =>
  (!range.gt || value > range.gt) &&
  (!range.lte || value <= range.lte) &&
  (!range.lt || value < range.lt);
const oldestFirst = (a: { updatedAt: Date; id: string }, b: { updatedAt: Date; id: string }) =>
  a.updatedAt.getTime() - b.updatedAt.getTime() || a.id.localeCompare(b.id);

/** Compare-and-swap, as Postgres does it. */
const claimIn = (rows: Array<{ id: string; status: string; updatedAt: Date }>) => async ({ where, data }: Claim) => {
  const row = rows.find(
    (r) => r.id === where.id && r.status === where.status && +r.updatedAt === +where.updatedAt,
  );
  if (!row) return { count: 0 };
  row.updatedAt = data.updatedAt;
  return { count: 1 };
};

let paid: Set<string>;
let calls: Map<string, number>;

beforeEach(() => {
  vi.clearAllMocks();
  payments.length = 0;
  refunds.length = 0;
  paid = new Set();
  calls = new Map();
  db.payment.findMany.mockImplementation(async ({ where, take }: { where: { OR: Band[] }; take: number }) =>
    payments
      .filter(
        (p) =>
          p.status === "CREATED" &&
          where.OR.some((b) => inRange(p.updatedAt, b.updatedAt) && inRange(p.expiresAt, b.order.expiresAt)),
      )
      .sort(oldestFirst)
      .slice(0, take)
      .map((p) => ({ ...p })),
  );
  db.payment.updateMany.mockImplementation(claimIn(payments));
  provider.fetchOrder.mockImplementation(async (ref: string) => {
    calls.set(ref, (calls.get(ref) ?? 0) + 1);
    return { status: paid.has(ref) ? "paid" : "created", amountPaidMinor: 1n, currency: "INR" };
  });
  provider.findCapturedPayment.mockResolvedValue({ providerPaymentRef: "pay_1", method: "UPI" });
  fulfill.mockImplementation(async ({ providerOrderRef }: { providerOrderRef: string }) => {
    payments.find((p) => p.providerOrderRef === providerOrderRef)!.status = "CAPTURED";
    return { outcome: "fulfilled" };
  });
});

const T0 = Date.UTC(2027, 0, 1);

function addOrder(n: number, expiredAtMin: number) {
  const id = String(n).padStart(6, "0");
  const expiresAt = new Date(T0 + expiredAtMin * MIN);
  payments.push({
    id,
    status: "CREATED",
    providerOrderRef: id,
    orderId: id,
    expiresAt,
    updatedAt: new Date(expiresAt.getTime() - 30 * MIN),
  });
  return id;
}

/** Runs 15 to 30 minutes apart, the worst Vercel Hobby's jitter does. */
async function sweepUntil(endMin: number, startMin = 0) {
  let at = startMin;
  for (let i = 0; at <= endMin; i++) {
    await reconcileUnpaidOrders(new Date(T0 + at * MIN));
    at += [15, 30, 22, 17, 28][i % 5]!;
  }
}

describe("reconcileUnpaidOrders", () => {
  it("finds a paid order whatever minute it expired at", async () => {
    for (let i = 0; i < 60; i++) paid.add(addOrder(i, i));
    await sweepUntil(180);
    expect(payments.every((p) => p.status === "CAPTURED")).toBe(true);
  });

  it("finds a paid order the scheduler missed for most of a day", async () => {
    paid.add(addOrder(1, 0));
    await sweepUntil(23.5 * 60, 20 * 60);
    expect(payments[0]!.status).toBe("CAPTURED");
  });

  it("asks about an abandoned order a bounded number of times, and stops after a day", async () => {
    addOrder(1, 0);
    await sweepUntil(72 * 60);
    expect(calls.get("000001")).toBeGreaterThanOrEqual(4);
    expect(calls.get("000001")).toBeLessThanOrEqual(12);
  });

  it("reaches one paid order behind hundreds of abandoned ones, within its call allowance", async () => {
    for (let i = 0; i < 400; i++) addOrder(i, 0);
    paid.add(addOrder(999_999, 0));
    await sweepUntil(24 * 60);
    expect(payments.at(-1)!.status).toBe("CAPTURED");
    expect(calls.size).toBe(401);
  });

  it("serves an order that just expired while an older backlog is waiting", async () => {
    for (let i = 0; i < 400; i++) addOrder(i, -5 * 60);
    paid.add(addOrder(999_999, 0));
    await reconcileUnpaidOrders(new Date(T0 + 5 * MIN));
    expect(payments.at(-1)!.status).toBe("CAPTURED");
  });

  it("gives every order a turn when some always error", async () => {
    for (let i = 0; i < 60; i++) addOrder(i, 0);
    const good = addOrder(999_999, 0);
    paid.add(good);
    const answer = provider.fetchOrder.getMockImplementation()!;
    provider.fetchOrder.mockImplementation(async (ref: string) => {
      if (ref !== good) throw new Error("502");
      return answer(ref);
    });
    await sweepUntil(120);
    expect(payments.at(-1)!.status).toBe("CAPTURED");
  });

  it("leaves an order another run has claimed since it was read", async () => {
    addOrder(1, 0);
    db.payment.updateMany.mockResolvedValue({ count: 0 });
    expect(await reconcileUnpaidOrders(new Date(T0 + MIN))).toEqual({ checked: 0, recovered: 0 });
    expect(provider.fetchOrder).not.toHaveBeenCalled();
  });
});

describe("a provider that takes eight seconds for each call", () => {
  afterEach(() => void vi.useRealTimers());
  const slowly = () => vi.setSystemTime(Date.now() + 8_000);

  it("gets no more orders once the time is up, and the next runs ask about the rest", async () => {
    for (let i = 0; i < 20; i++) addOrder(i, 0);
    vi.useFakeTimers({ toFake: ["Date"] });
    const answer = provider.fetchOrder.getMockImplementation()!;
    provider.fetchOrder.mockImplementation(async (ref: string) => (slowly(), answer(ref)));
    const run = (minutes: number) => reconcileUnpaidOrders(new Date(T0 + minutes * MIN), Date.now() + 30_000);
    expect(await run(1)).toEqual({ checked: 4, recovered: 0 });
    for (const minutes of [2, 3, 4, 5]) await run(minutes);
    expect(calls.size).toBe(20);
  });

  it("gets no more refunds either", async () => {
    for (let i = 0; i < 20; i++) refunds.push({ id: String(i), status: "PROCESSING", decidedAt: new Date(T0), updatedAt: new Date(T0) });
    vi.useFakeTimers({ toFake: ["Date"] });
    db.refund.findMany.mockResolvedValue(refunds.map((r) => ({ ...r })));
    db.refund.updateMany.mockImplementation(claimIn(refunds));
    db.refund.findUnique.mockImplementation(async () => {
      slowly();
      throw new Error("timed out");
    });
    await sweepStuckRefunds(new Date(T0 + 30 * MIN), Date.now() + 25_000);
    expect(db.refund.findUnique).toHaveBeenCalledTimes(4);
  });
});

describe("sweepStuckRefunds", () => {
  it("tries every refund even when the oldest twenty never finish", async () => {
    for (let i = 0; i < 50; i++) {
      const at = new Date(T0 - (100 - i) * MIN);
      refunds.push({ id: String(i).padStart(3, "0"), status: "PROCESSING", decidedAt: at, updatedAt: at });
    }
    db.refund.findMany.mockImplementation(async (args: { orderBy: unknown; take: number }) => {
      expect(args.orderBy).toEqual([{ updatedAt: "asc" }, { id: "asc" }]);
      return [...refunds].sort(oldestFirst).slice(0, args.take).map((r) => ({ ...r }));
    });
    db.refund.updateMany.mockImplementation(claimIn(refunds));
    const tried = new Set<string>();
    db.refund.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
      tried.add(where.id);
      throw new Error("still open");
    });

    for (let run = 0; run < 3; run++) await sweepStuckRefunds(new Date(T0 + run * 15 * MIN));
    expect(tried.size).toBe(50);
  });
});
