import { afterEach, describe, expect, it, vi } from "vitest";

import { reviewHeldDispute, settleHeldDispute } from "@/actions/disputes";
import { recordPayout } from "@/actions/ops";
import { decideRefund, requestRefund } from "@/actions/refunds";
import { HOLDING_DISPUTE_WHERE } from "@/lib/commerce/dispute-hold";
import { remindAboutDisputes, sweepDisputes } from "@/lib/commerce/disputes";
import { payoutPositions } from "@/lib/commerce/payout-eligibility";
import { sweepStuckRefunds } from "@/lib/commerce/refunds";
import { handleRazorpaySubscriptionEvent } from "@/lib/commerce/subscriptions";
import { db } from "@/lib/db";

import { buy, deliverWebhook } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import {
  boughtProject,
  createCourse,
  createTenant,
  createUser,
  enrol,
  type TestUser,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** Payment disputes, and what may be paid out to a seller. */

const razorpay = vi.hoisted(() => ({
  cancelRazorpaySubscription: vi.fn(async () => undefined),
  fetchRazorpaySubscription: vi.fn(async () => ({ status: "active" })),
}));
vi.mock("@/lib/payments/razorpay", () => razorpay);

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

const DAY = 86_400_000;
const PRICE = 118_000n;
const T0 = Math.floor(Date.now() / 1000);

type EventName = "created" | "action_required" | "under_review" | "won" | "lost" | "closed";

/** A dispute event as Razorpay documents it. `second` orders the events. */
function disputeEvent(
  name: EventName,
  paymentRef: string,
  opts: { second?: number; amount?: bigint; deducted?: bigint; phase?: string; id?: string } = {},
) {
  const amount = Number(opts.amount ?? PRICE);
  return {
    event: `payment.dispute.${name}`,
    created_at: T0 + (opts.second ?? 0),
    payload: {
      payment: { entity: { id: paymentRef, amount, currency: "INR" } },
      dispute: {
        entity: {
          id: opts.id ?? `disp_${paymentRef}`,
          payment_id: paymentRef,
          amount,
          amount_deducted: Number(opts.deducted ?? (name === "lost" ? amount : 0)),
          currency: "INR",
          reason_code: "goods_not_received",
          respond_by: T0 + 2 * 86_400,
          status: name === "created" || name === "action_required" ? "open" : name,
          phase: opts.phase ?? "chargeback",
        },
      },
    },
  };
}

let deliveries = 0;
async function deliver(event: unknown) {
  const response = await deliverWebhook(event, `evt_dispute_${++deliveries}`);
  expect(response.status).toBe(200);
  return response;
}

async function soldCourse() {
  const { tenant } = await createTenant();
  const { course } = await createCourse(tenant.id, { priceMinor: PRICE });
  const learner = await createUser();
  const admin = await createUser({ role: "admin" });
  const order = await buy(learner, [course.id]);
  const item = await db.orderItem.findFirstOrThrow({ where: { orderId: order.orderId } });
  const account = await sellerAccount(tenant.id);
  return {
    tenant,
    course,
    learner,
    admin,
    order,
    item,
    account,
    paymentRef: order.providerPaymentRef,
  };
}

const sellerAccount = (organizationId: string) =>
  db.ledgerAccount.findFirstOrThrow({ where: { organizationId, kind: "EARNINGS_PAYABLE" } });

const onlyDispute = () => db.paymentDispute.findFirstOrThrow();

const positionAt = async (accountId: string, now: Date) =>
  (await payoutPositions(db, [accountId], now)).get(accountId)!;

const inDays = (days: number) => new Date(Date.now() + days * DAY);

const openGrants = (orderItemId: string) =>
  db.enrollmentGrant.count({ where: { orderItemId, revokedAt: null } });

/** Credit minus debit per account over an item's postings; all zero once it is fully reversed. */
async function netOfItem(orderItemId: string) {
  const rows = await db.ledgerEntry.findMany({ where: { transaction: { orderItemId } } });
  const net = new Map<string, bigint>();
  for (const e of rows) {
    const signed = e.direction === "CREDIT" ? e.amountMinor : -e.amountMinor;
    net.set(e.accountId, (net.get(e.accountId) ?? 0n) + signed);
  }
  return [...net.values()];
}

const pay = (admin: TestUser, ledgerAccountId: string, amountMinor: bigint, reference: string) => {
  actAs(admin);
  return recordPayout({ ledgerAccountId, amountRupees: Number(amountMinor) / 100, reference });
};

/**
 * Moves the clock for staff who sign in on that day and give their two-factor code then. The pass that
 * `createUser` sets up lasts an hour, so without a new one the guard rightly refuses them.
 */
async function staffOn(day: Date, staff: TestUser) {
  await db.verification.updateMany({
    where: { identifier: `two-factor-passed:sess_${staff.id}` },
    data: { expiresAt: new Date(day.getTime() + 3_600_000) },
  });
  if (vi.isFakeTimers()) vi.setSystemTime(day);
  else vi.useFakeTimers({ toFake: ["Date"], now: day });
}

const askRefund = (learner: TestUser, orderItemId: string) => {
  actAs(learner);
  return requestRefund({ orderItemId });
};

describe("an open dispute", () => {
  it("is recorded once, tells staff, and holds refunds and the payout but not the access", async () => {
    const { learner, admin, item, account, paymentRef } = await soldCourse();
    const event = disputeEvent("created", paymentRef);
    await deliverWebhook(event, "evt_same");
    await deliverWebhook(event, "evt_same");
    await deliver(event);

    expect(await db.paymentDispute.count()).toBe(1);
    expect(await onlyDispute()).toMatchObject({
      status: "OPEN",
      amountMinor: PRICE,
      respondBy: new Date((T0 + 2 * 86_400) * 1000),
      staffReason: null,
    });
    const notices = await db.notification.findMany({ where: { userId: admin.id } });
    expect(notices).toHaveLength(1);
    expect(notices[0]!.body).toMatch(/₹1,180.*goods_not_received.*Reply by/);

    expect((await askRefund(learner, item.id))?.serverError).toContain("dispute");
    expect(await db.refund.count()).toBe(0);
    expect(await openGrants(item.id)).toBe(1);
    expect(await positionAt(account.id, inDays(46))).toMatchObject({
      eligibleMinor: 0n,
      waitingMinor: item.sellerEarningsMinor,
    });
  });

  it("reminds staff daily while the reply is due", async () => {
    const { admin, paymentRef } = await soldCourse();
    await deliver(disputeEvent("created", paymentRef));
    expect(await remindAboutDisputes()).toEqual({ disputeRemindersSent: 1 });
    expect(await remindAboutDisputes()).toEqual({ disputeRemindersSent: 0 });
    expect(await db.notification.count({ where: { userId: admin.id } })).toBe(2);
    await deliver(disputeEvent("under_review", paymentRef, { second: 10 }));
    expect(await remindAboutDisputes(inDays(1.5))).toEqual({ disputeRemindersSent: 0 });
  });

  it("does not go back when an older event arrives late", async () => {
    const { paymentRef } = await soldCourse();
    await deliver(disputeEvent("under_review", paymentRef, { second: 20 }));
    await deliver(disputeEvent("created", paymentRef, { second: 0 }));
    expect((await onlyDispute()).status).toBe("UNDER_REVIEW");
    await deliver(disputeEvent("action_required", paymentRef, { second: 30 }));
    expect((await onlyDispute()).status).toBe("OPEN");
  });

  it("that is won releases the hold and changes nothing else", async () => {
    const { learner, item, account, paymentRef } = await soldCourse();
    await deliver(disputeEvent("created", paymentRef));
    const postings = await db.ledgerTransaction.count();
    await deliver(disputeEvent("won", paymentRef, { second: 20 }));
    await deliver(disputeEvent("created", paymentRef));
    expect(await onlyDispute()).toMatchObject({ status: "WON", staffReason: null });
    expect(await db.ledgerTransaction.count()).toBe(postings);
    expect(await openGrants(item.id)).toBe(1);
    expect((await positionAt(account.id, inDays(46))).eligibleMinor).toBe(item.sellerEarningsMinor);
    expect((await askRefund(learner, item.id))?.serverError).toBeUndefined();
  });
});

describe("a dispute that Razorpay closed", () => {
  async function closedDispute() {
    const sale = await soldCourse();
    await deliver(disputeEvent("created", sale.paymentRef, { phase: "fraud" }));
    await deliver(disputeEvent("closed", sale.paymentRef, { second: 20, phase: "fraud" }));
    return { ...sale, dispute: await onlyDispute() };
  }
  const NOTE = "Checked the payment in the dashboard.";
  const settleAs = (
    staff: TestUser,
    disputeId: string,
    decision: "MONEY_KEPT" | "MONEY_RETURNED",
    note = NOTE,
  ) => {
    actAs(staff);
    return settleHeldDispute({ disputeId, decision, note });
  };

  it("stays on hold until staff say what happened", async () => {
    const { learner, admin, item, account, dispute } = await closedDispute();
    expect(dispute).toMatchObject({ status: "CLOSED", staffReason: "CLOSED_WITHOUT_RESULT" });
    expect((await positionAt(account.id, inDays(46))).eligibleMinor).toBe(0n);
    expect((await askRefund(learner, item.id))?.serverError).toContain("dispute");
    // Only an admin, and only with a note.
    expect((await settleAs(learner, dispute.id, "MONEY_KEPT"))?.serverError).toBeTruthy();
    expect((await settleAs(admin, dispute.id, "MONEY_KEPT", " "))?.validationErrors).toBeTruthy();
    expect((await onlyDispute()).staffDecision).toBeNull();
  });

  it("shows staff what Razorpay says, and works when Razorpay does not answer", async () => {
    const { admin, dispute } = await closedDispute();
    actAs(admin);
    fakeProvider.disputeFacts = { status: "closed", deductedMinor: 0n, refundedMinor: PRICE };
    const seen = await reviewHeldDispute({ disputeId: dispute.id });
    expect(seen?.data?.razorpay).toMatch(/closed.*₹1,180 of the payment is refunded/);
    // Our books have no refund, so "we kept the money" cannot be true.
    expect(seen?.data?.choices).toEqual({
      kept: expect.stringContaining("did get money back"),
      returned: null,
    });
    fakeProvider.disputeFacts = null;
    expect((await reviewHeldDispute({ disputeId: dispute.id }))?.data?.razorpay).toContain(
      "could not",
    );
  });

  it("releases the hold and changes nothing else when the customer did not get the money", async () => {
    const { admin, item, account, dispute } = await closedDispute();
    const postings = await db.ledgerTransaction.count();
    expect((await settleAs(admin, dispute.id, "MONEY_KEPT"))?.serverError).toBeUndefined();
    expect(await onlyDispute()).toMatchObject({
      status: "CLOSED",
      staffDecision: "MONEY_KEPT",
      staffDecidedById: admin.id,
      staffNote: NOTE,
      settledAt: null,
    });
    expect(await db.ledgerTransaction.count()).toBe(postings);
    expect(await openGrants(item.id)).toBe(1);
    expect((await positionAt(account.id, inDays(46))).eligibleMinor).toBe(item.sellerEarningsMinor);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: "dispute.settled_by_staff" },
      include: { changes: true },
    });
    expect(audit).toMatchObject({ actorUserId: admin.id, entityId: dispute.id });
    expect(JSON.stringify(audit.changes)).not.toContain(NOTE);
    expect((await settleAs(admin, dispute.id, "MONEY_RETURNED"))?.serverError).toContain("already");

    // Razorpay reopens it later: the hold comes back.
    await deliver(disputeEvent("created", dispute.providerPaymentRef, { second: 30 }));
    expect(await onlyDispute()).toMatchObject({
      status: "CLOSED",
      staffReason: "CHANGED_AFTER_DECISION",
      staffDecision: null,
    });
    expect((await positionAt(account.id, inDays(46))).eligibleMinor).toBe(0n);
  });

  it("reverses the sale once when the customer got all of it back", async () => {
    const { admin, item, dispute } = await closedDispute();
    expect((await settleAs(admin, dispute.id, "MONEY_RETURNED"))?.serverError).toBeUndefined();
    expect((await settleAs(admin, dispute.id, "MONEY_RETURNED"))?.serverError).toContain("already");
    expect(await onlyDispute()).toMatchObject({
      status: "CLOSED",
      staffDecision: "MONEY_RETURNED",
      settledMinor: PRICE,
    });
    expect(await db.ledgerTransaction.count({ where: { kind: "CHARGEBACK" } })).toBe(1);
    expect((await netOfItem(item.id)).every((v) => v === 0n)).toBe(true);
    expect(await openGrants(item.id)).toBe(0);
    expect(await db.invoice.count({ where: { kind: "CREDIT_NOTE" } })).toBe(1);
  });

  it("is not settled as kept when Razorpay shows a refund that our books do not have", async () => {
    const { admin, dispute } = await closedDispute();
    fakeProvider.disputeFacts = { status: "closed", deductedMinor: 0n, refundedMinor: PRICE };
    expect((await settleAs(admin, dispute.id, "MONEY_KEPT"))?.serverError).toContain(
      "more refunded",
    );
    expect((await onlyDispute()).staffDecision).toBeNull();
    expect((await settleAs(admin, dispute.id, "MONEY_RETURNED"))?.serverError).toBeUndefined();
  });

  it("is reversed past an approved refund only when Razorpay confirms it never got that refund", async () => {
    const { learner, admin, item, paymentRef } = await soldCourse();
    await askRefund(learner, item.id);
    const { id: refundId, amountMinor } = await db.refund.findFirstOrThrow();
    await db.refund.update({
      where: { id: refundId },
      data: { status: "PROCESSING", decidedAt: new Date(Date.now() - DAY) },
    });
    await deliver(disputeEvent("closed", paymentRef));
    const { id } = await onlyDispute();
    const settle = () => settleAs(admin, id, "MONEY_RETURNED");

    // A request could still be running from before the hold.
    expect((await settle())?.serverError).toContain("few minutes");
    await db.paymentDispute.update({ where: { id }, data: { updatedAt: inDays(-1) } });

    const lookup = vi
      .spyOn(fakeProvider, "findRefund")
      .mockRejectedValueOnce(new Error("ETIMEDOUT"));
    expect((await settle())?.serverError).toContain("could not be asked");
    lookup.mockResolvedValueOnce({
      providerRefundRef: "rfnd_1",
      status: "pending",
      raw: {},
      paymentRef,
      amountMinor,
    });
    expect((await settle())?.serverError).toContain("on its way");
    lookup.mockRestore();
    expect((await db.refund.findFirstOrThrow()).status).toBe("PROCESSING");

    expect((await settle())?.serverError).toBeUndefined();
    expect(await db.refund.findFirstOrThrow()).toMatchObject({
      id: refundId,
      amountMinor,
      status: "FAILED",
      // Nothing is owed: the customer has the money.
      failureClosedAt: expect.any(Date),
    });
    expect(await sweepStuckRefunds()).toMatchObject({ processed: 0 });
    expect(fakeProvider.refundCalls).toBe(0);
    expect((await netOfItem(item.id)).every((v) => v === 0n)).toBe(true);
    expect(await db.ledgerTransaction.count({ where: { kind: "CHARGEBACK" } })).toBe(1);
  });

  it("cannot be settled while Razorpay says that it is open", async () => {
    const { admin, dispute } = await closedDispute();
    fakeProvider.disputeFacts = { status: "under_review", deductedMinor: 0n, refundedMinor: 0n };
    expect((await settleAs(admin, dispute.id, "MONEY_KEPT"))?.serverError).toContain("still open");
    expect((await onlyDispute()).staffDecision).toBeNull();
  });

  it("cannot be reversed when only a part of the payment was disputed", async () => {
    const { admin, item, paymentRef } = await soldCourse();
    await deliver(disputeEvent("closed", paymentRef, { amount: 40_000n }));
    const { id } = await onlyDispute();
    expect((await settleAs(admin, id, "MONEY_RETURNED"))?.serverError).toContain("developer");
    expect(await openGrants(item.id)).toBe(1);
    expect(await onlyDispute()).toMatchObject({ staffDecision: null, settledAt: null });
  });
});

describe("a lost dispute", () => {
  it("reverses the sale once, ends only that purchase's access and issues one credit note", async () => {
    const { learner, item, order, account, paymentRef } = await soldCourse();
    // The learner also holds the course some other way.
    const { enrollmentId } = await db.enrollmentGrant.findFirstOrThrow({
      where: { orderItemId: item.id },
    });
    await db.enrollmentGrant.create({ data: { enrollmentId, source: "FREE" } });

    await deliver(disputeEvent("created", paymentRef));
    await deliver(disputeEvent("lost", paymentRef, { second: 20 }));
    await deliver(disputeEvent("lost", paymentRef, { second: 20 }));
    await deliver(disputeEvent("under_review", paymentRef, { second: 10 }));
    await sweepDisputes();

    const dispute = await onlyDispute();
    expect(dispute).toMatchObject({
      status: "LOST",
      settledAt: expect.any(Date),
      staffReason: null,
    });
    expect(
      await db.ledgerTransaction.count({ where: { kind: "CHARGEBACK", disputeId: dispute.id } }),
    ).toBe(1);
    expect((await netOfItem(item.id)).every((v) => v === 0n)).toBe(true);
    expect(await positionAt(account.id, inDays(46))).toMatchObject({ balanceMinor: 0n });
    expect(await openGrants(item.id)).toBe(0);
    expect(await db.enrollmentGrant.count({ where: { enrollmentId, revokedAt: null } })).toBe(1);
    expect(await db.order.findUniqueOrThrow({ where: { id: order.orderId } })).toMatchObject({
      status: "REFUNDED",
    });
    const notes = await db.invoice.findMany({ where: { kind: "CREDIT_NOTE" } });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ disputeId: dispute.id, refundId: null, totalMinor: PRICE });
    expect((await askRefund(learner, item.id))?.serverError).toBeTruthy();
  });

  it("that arrives before every other event is settled the same way", async () => {
    const { item, paymentRef } = await soldCourse();
    await deliver(disputeEvent("lost", paymentRef, { second: 20 }));
    await deliver(disputeEvent("created", paymentRef));
    expect(await onlyDispute()).toMatchObject({ status: "LOST", settledAt: expect.any(Date) });
    expect((await netOfItem(item.id)).every((v) => v === 0n)).toBe(true);
  });

  it("after the payout leaves the seller owing it, taken from later sales", async () => {
    const { tenant, course, admin, item, account, paymentRef } = await soldCourse();
    const earned = item.sellerEarningsMinor!;
    await staffOn(inDays(46), admin);
    expect((await pay(admin, account.id, earned, "utr-first"))?.serverError).toBeUndefined();
    vi.useRealTimers();

    await deliver(disputeEvent("lost", paymentRef));
    expect(await positionAt(account.id, inDays(46))).toMatchObject({
      balanceMinor: -earned,
      eligibleMinor: 0n,
      waitingMinor: 0n,
    });

    // Two more sales: the first only pays the debt.
    await buy(await createUser(), [course.id]);
    expect((await positionAt((await sellerAccount(tenant.id)).id, inDays(46))).eligibleMinor).toBe(
      0n,
    );
    await buy(await createUser(), [course.id]);
    expect((await positionAt(account.id, inDays(46))).eligibleMinor).toBe(earned);
  });

  it("stops an unfinished project run and leaves the mentor's fees alone", async () => {
    const { item, instance, assignment } = await boughtProject({
      run: { status: "IN_PROGRESS", startedAt: inDays(-5), mentorKickoffAt: inDays(-4) },
    });
    await deliver(disputeEvent("lost", `pay_${item.id}`));
    expect(
      (await db.projectInstance.findUniqueOrThrow({ where: { id: instance.id } })).status,
    ).toBe("REFUNDED");
    expect(
      (await db.mentorAssignment.findUniqueOrThrow({ where: { id: assignment.id } })).unassignedAt,
    ).not.toBeNull();
    expect(await db.ledgerEntry.count({ where: { account: { ownerKind: "MENTOR" } } })).toBe(0);
  });

  it("for part of the payment reverses nothing and waits for a person", async () => {
    const { admin, item, account, paymentRef } = await soldCourse();
    await deliver(disputeEvent("lost", paymentRef, { amount: 40_000n }));
    expect(await onlyDispute()).toMatchObject({ staffReason: "AMOUNT_DIFFERS", settledAt: null });
    expect(await db.ledgerTransaction.count({ where: { kind: "CHARGEBACK" } })).toBe(0);
    expect(await openGrants(item.id)).toBe(1);
    expect((await positionAt(account.id, inDays(46))).eligibleMinor).toBe(0n);
    expect(
      await db.notification.count({
        where: { userId: admin.id, title: "A dispute needs a person" },
      }),
    ).toBe(1);
  });

  it("does not follow a dispute that was won and then challenged again", async () => {
    const { item, account, paymentRef } = await soldCourse();
    await deliver(disputeEvent("won", paymentRef, { second: 20 }));
    await deliver(disputeEvent("created", paymentRef, { second: 30, phase: "pre_arbitration" }));
    expect(await onlyDispute()).toMatchObject({
      status: "WON",
      staffReason: "CHANGED_AFTER_DECISION",
    });
    expect(await openGrants(item.id)).toBe(1);
    expect((await positionAt(account.id, inDays(46))).eligibleMinor).toBe(0n);
  });

  it("that is contradicted after its sale was reversed holds nothing", async () => {
    const { tenant, course, paymentRef } = await soldCourse();
    await deliver(disputeEvent("lost", paymentRef, { second: 20 }));
    await deliver(disputeEvent("won", paymentRef, { second: 30 }));
    expect(await onlyDispute()).toMatchObject({
      status: "LOST",
      staffReason: "CHANGED_AFTER_DECISION",
      settledAt: expect.any(Date),
    });
    expect(await db.paymentDispute.count({ where: HOLDING_DISPUTE_WHERE })).toBe(0);
    await buy(await createUser(), [course.id]);
    const later = await positionAt((await sellerAccount(tenant.id)).id, inDays(46));
    expect(later.eligibleMinor).toBe(later.balanceMinor);
    expect(later.eligibleMinor).toBeGreaterThan(0n);
  });
});

describe("a dispute and a refund of one payment", () => {
  it("keeps a requested refund from being approved, and closes the request when it is lost", async () => {
    const { learner, admin, item, paymentRef } = await soldCourse();
    await askRefund(learner, item.id);
    const refund = await db.refund.findFirstOrThrow();
    await deliver(disputeEvent("created", paymentRef));
    actAs(admin);
    const decided = await decideRefund({ refundId: refund.id, decision: "APPROVED" });
    expect(decided?.serverError).toContain("disputed");
    expect(fakeProvider.refundCalls).toBe(0);

    await deliver(disputeEvent("lost", paymentRef, { second: 20 }));
    expect((await db.refund.findFirstOrThrow()).status).toBe("REJECTED");
    expect((await onlyDispute()).settledAt).not.toBeNull();
  });

  /** Approved, but the function died before Razorpay was asked. */
  async function approvedNotSent(learner: TestUser, itemId: string) {
    await askRefund(learner, itemId);
    const { id } = await db.refund.findFirstOrThrow();
    return db.refund.update({
      where: { id },
      data: { status: "PROCESSING", decidedAt: new Date(Date.now() - 3_600_000) },
    });
  }

  it("does not send an approved refund until the dispute is won", async () => {
    const { learner, item, paymentRef } = await soldCourse();
    await approvedNotSent(learner, item.id);
    await deliver(disputeEvent("created", paymentRef));
    expect(await sweepStuckRefunds()).toMatchObject({ pending: 1 });
    expect(fakeProvider.refundCalls).toBe(0);
    await deliver(disputeEvent("won", paymentRef, { second: 20 }));
    expect(await sweepStuckRefunds()).toMatchObject({ processed: 1 });
    expect(fakeProvider.refundCalls).toBe(1);
  });

  it("drops an unsent refund when the dispute is lost, then reverses the sale once", async () => {
    const { learner, item, paymentRef } = await soldCourse();
    await approvedNotSent(learner, item.id);
    await deliver(disputeEvent("lost", paymentRef));
    // It waits: the refund could already be at Razorpay.
    expect(await onlyDispute()).toMatchObject({ settledAt: null, staffReason: null });
    expect(await sweepStuckRefunds()).toMatchObject({ failed: 1 });
    expect(await sweepDisputes()).toMatchObject({ decided: 1 });
    expect(fakeProvider.refundCalls).toBe(0);
    expect((await netOfItem(item.id)).every((v) => v === 0n)).toBe(true);
    expect(await db.invoice.count({ where: { kind: "CREDIT_NOTE" } })).toBe(1);
  });

  it("keeps an unsent refund waiting when the bank took only a part, and tells staff", async () => {
    const { learner, admin, item, paymentRef } = await soldCourse();
    await approvedNotSent(learner, item.id);
    await deliver(disputeEvent("lost", paymentRef, { amount: 40_000n }));
    expect(await sweepStuckRefunds()).toMatchObject({ pending: 1, failed: 0 });
    expect(fakeProvider.refundCalls).toBe(0);
    expect(await db.refund.findFirstOrThrow()).toMatchObject({
      status: "PROCESSING",
      failureReason: null,
    });
    expect((await onlyDispute()).staffReason).toBe("AMOUNT_DIFFERS");
    const told = { userId: admin.id, title: "A dispute needs a person" };
    expect(await db.notification.count({ where: told })).toBe(1);
    actAs(admin);
    for (const decision of ["MONEY_KEPT", "MONEY_RETURNED"] as const) {
      const { id } = await onlyDispute();
      const settled = await settleHeldDispute({
        disputeId: id,
        decision,
        note: "Looked at the bank letter.",
      });
      expect(settled?.serverError).toBeTruthy();
    }
  });

  it("finishes a refund that was already at Razorpay, and sends the double payment to staff", async () => {
    const { learner, item, paymentRef } = await soldCourse();
    const refund = await approvedNotSent(learner, item.id);
    await fakeProvider.refund({
      providerPaymentRef: paymentRef,
      amountMinor: refund.amountMinor,
      refundId: refund.id,
    });
    await deliver(disputeEvent("lost", paymentRef));
    expect(await sweepStuckRefunds()).toMatchObject({ processed: 1 });
    await sweepDisputes();
    expect(await onlyDispute()).toMatchObject({ staffReason: "AMOUNT_DIFFERS", settledAt: null });
    // The sale is reversed by the refund alone.
    expect((await netOfItem(item.id)).every((v) => v === 0n)).toBe(true);
  });
});

describe("a dispute of another kind of payment", () => {
  it("that we do not know is kept, reported, and settled when the payment turns up", async () => {
    const { item, paymentRef } = await soldCourse();
    await deliver(disputeEvent("lost", "pay_nobody"));
    expect(await onlyDispute()).toMatchObject({ paymentId: null, staffReason: "UNKNOWN_PAYMENT" });
    await sweepDisputes();
    expect((await onlyDispute()).paymentId).toBeNull();

    await db.payment.update({
      where: {
        provider_providerPaymentRef: { provider: "RAZORPAY", providerPaymentRef: paymentRef },
      },
      data: { providerPaymentRef: "pay_nobody" },
    });
    expect(await sweepDisputes()).toMatchObject({ linked: 1, decided: 1 });
    expect(await onlyDispute()).toMatchObject({ staffReason: null, settledAt: expect.any(Date) });
    expect((await netOfItem(item.id)).every((v) => v === 0n)).toBe(true);
  });

  async function subscriber() {
    const user = await createUser();
    const plan = await db.subscriptionPlan.create({ data: { code: "PLUS", name: "Plus" } });
    const sub = await db.subscription.create({
      data: {
        userId: user.id,
        planId: plan.id,
        mode: "TEST",
        providerSubRef: "sub_1",
        billingStateCode: "29",
      },
    });
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    await enrol(user, course.id, { grant: { source: "SUBSCRIPTION", subscriptionId: sub.id } });
    const charge = (paymentRef: string) =>
      handleRazorpaySubscriptionEvent(
        "subscription.charged",
        {
          payload: {
            subscription: {
              entity: { id: "sub_1", current_start: T0, current_end: T0 + 30 * 86_400 },
            },
            payment: { entity: { id: paymentRef, method: "upi", amount: Number(PRICE) } },
          },
        },
        "TEST",
      );
    return { sub, charge };
  }

  it("for the current membership period ends the membership and its access", async () => {
    const { sub, charge } = await subscriber();
    await charge("pay_sub_1");
    await deliver(disputeEvent("lost", "pay_sub_1"));
    expect((await db.subscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe(
      "CANCELLED",
    );
    expect(
      await db.enrollmentGrant.count({ where: { subscriptionId: sub.id, revokedAt: null } }),
    ).toBe(0);
    expect(razorpay.cancelRazorpaySubscription).toHaveBeenCalledExactlyOnceWith("sub_1", false);
    const entries = await db.ledgerEntry.findMany({
      where: { transaction: { subscriptionId: sub.id } },
    });
    const net = entries.reduce(
      (sum, e) => sum + (e.direction === "CREDIT" ? e.amountMinor : -e.amountMinor),
      0n,
    );
    expect(net).toBe(0n);
    expect(await db.ledgerTransaction.count({ where: { kind: "CHARGEBACK" } })).toBe(1);
    const note = await db.invoice.findFirstOrThrow({ where: { kind: "CREDIT_NOTE" } });
    expect(note).toMatchObject({ subscriptionId: sub.id, totalMinor: PRICE });
  });

  it("keeps trying to cancel the mandate until Razorpay confirms", async () => {
    const admin = await createUser({ role: "admin" });
    const { charge } = await subscriber();
    await charge("pay_sub_1");
    razorpay.cancelRazorpaySubscription.mockRejectedValueOnce(new Error("ETIMEDOUT"));
    const lost = disputeEvent("lost", "pay_sub_1");
    await deliver(lost);
    expect((await onlyDispute()).mandateToCancel).toBe("sub_1");
    // Staff were told in the transaction, whatever happened to the call.
    const notice = await db.notification.findFirstOrThrow({ where: { userId: admin.id } });
    expect(notice.body).toContain("sub_1");
    expect(notice.body).not.toContain("sale has been reversed");

    // Too soon for the sweep; a repeat of the event tries again.
    expect(await sweepDisputes()).toMatchObject({ mandatesCancelled: 0 });
    razorpay.cancelRazorpaySubscription.mockRejectedValueOnce(new Error("ETIMEDOUT"));
    await deliver(lost);
    expect((await onlyDispute()).mandateToCancel).toBe("sub_1");

    vi.useFakeTimers({ toFake: ["Date"], now: inDays(1) });
    razorpay.cancelRazorpaySubscription.mockRejectedValueOnce(new Error("already cancelled"));
    razorpay.fetchRazorpaySubscription.mockResolvedValueOnce({ status: "cancelled" });
    expect(await sweepDisputes()).toMatchObject({ mandatesCancelled: 1 });
    vi.useRealTimers();
    expect((await onlyDispute()).mandateToCancel).toBeNull();
    await deliver(lost);
    expect(razorpay.cancelRazorpaySubscription).toHaveBeenCalledTimes(3);
  });

  it("for a membership period that is over leaves today's membership", async () => {
    const { sub, charge } = await subscriber();
    await charge("pay_sub_1");
    await charge("pay_sub_2");
    await deliver(disputeEvent("lost", "pay_sub_1"));
    expect((await db.subscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe(
      "ACTIVE",
    );
    expect(
      await db.enrollmentGrant.count({ where: { subscriptionId: sub.id, revokedAt: null } }),
    ).toBe(1);
    expect((await onlyDispute()).settledAt).not.toBeNull();
  });

  it("for a licence leaves the licence and the books to staff", async () => {
    // No code takes a licence payment through Razorpay today; the row is made by hand.
    const { tenant } = await createTenant({ type: "ENTERPRISE" });
    const license = await db.orgLicense.create({
      data: {
        organizationId: tenant.id,
        kind: "CATALOG",
        scopeAll: true,
        seats: 1,
        status: "ACTIVE",
        activatedAt: new Date(),
        startsAt: new Date(),
        endsAt: inDays(30),
      },
    });
    await db.payment.create({
      data: {
        orgLicenseId: license.id,
        provider: "RAZORPAY",
        mode: "TEST",
        providerPaymentRef: "pay_licence",
        amountMinor: PRICE,
        status: "CAPTURED",
        capturedAt: new Date(),
      },
    });
    await deliver(disputeEvent("lost", "pay_licence"));
    expect(await onlyDispute()).toMatchObject({ staffReason: "LICENSE_PAYMENT", settledAt: null });
    expect((await db.orgLicense.findUniqueOrThrow({ where: { id: license.id } })).status).toBe(
      "ACTIVE",
    );
  });
});

describe("what can be paid out", () => {
  it("is a seller's sale from its 45th day, not its 44th", async () => {
    const { admin, item, account } = await soldCourse();
    const earned = item.sellerEarningsMinor!;
    const { postedAt } = await db.ledgerTransaction.findFirstOrThrow({
      where: { orderItemId: item.id },
    });
    const after = (days: number) => new Date(postedAt.getTime() + days * DAY);
    expect(await positionAt(account.id, after(44))).toMatchObject({
      eligibleMinor: 0n,
      waitingMinor: earned,
    });
    expect((await positionAt(account.id, new Date(after(45).getTime() - 1))).eligibleMinor).toBe(
      0n,
    );
    expect(await positionAt(account.id, after(45))).toMatchObject({
      eligibleMinor: earned,
      waitingMinor: 0n,
    });

    // The action applies the same rule.
    await staffOn(after(44), admin);
    expect((await pay(admin, account.id, earned, "utr-early"))?.serverError).toContain("45 days");
    await staffOn(after(45), admin);
    expect((await pay(admin, account.id, earned, "utr-ready"))?.serverError).toBeUndefined();
    expect((await pay(admin, account.id, earned, "utr-again"))?.serverError).toContain("exceeds");
    expect(await db.payout.count()).toBe(1);
  });

  it("records a transfer already made when the sale was disputed meanwhile, never above the balance", async () => {
    const { admin, item, account, paymentRef } = await soldCourse();
    const earned = item.sellerEarningsMinor!;
    await deliver(disputeEvent("created", paymentRef));
    actAs(admin);
    const record = (amountMinor: bigint, alreadySent: boolean) =>
      recordPayout({
        ledgerAccountId: account.id,
        amountRupees: Number(amountMinor) / 100,
        reference: "utr-sent",
        alreadySent,
      });
    expect((await record(earned, false))?.serverError).toContain("already sent");
    expect((await record(earned + 1n, true))?.serverError).toContain("exceeds");
    expect((await record(earned, true))?.serverError).toBeUndefined();
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: "payout.recorded" },
      include: { changes: true },
    });
    expect(audit.changes).toContainEqual(
      expect.objectContaining({ field: "alreadySent", after: "true" }),
    );
    expect(await positionAt(account.id, inDays(46))).toMatchObject({
      balanceMinor: 0n,
      eligibleMinor: 0n,
    });
  });

  it("records a transfer whose sale was lost before it was recorded, once and no more", async () => {
    const { tenant, admin, item } = await boughtProject();
    const earned = item.sellerEarningsMinor!;
    const payment = await db.payment.findFirstOrThrow({ where: { orderId: item.orderId } });
    // Sold 60 days ago, so it could have been in a transfer.
    const [seller, clearing] = await Promise.all([
      db.ledgerAccount.create({
        data: { ownerKind: "ORGANIZATION", kind: "EARNINGS_PAYABLE", organizationId: tenant.id },
      }),
      db.ledgerAccount.create({ data: { ownerKind: "PLATFORM", kind: "GATEWAY_CLEARING" } }),
    ]);
    await db.ledgerTransaction.create({
      data: {
        kind: "SALE",
        idempotencyKey: `sale:${item.id}`,
        paymentId: payment.id,
        orderItemId: item.id,
        postedAt: inDays(-60),
        entries: {
          create: [
            { accountId: clearing.id, direction: "DEBIT", amountMinor: earned },
            { accountId: seller.id, direction: "CREDIT", amountMinor: earned },
          ],
        },
      },
    });
    await deliver(disputeEvent("lost", `pay_${item.id}`));
    expect(await positionAt(seller.id, new Date())).toEqual({
      balanceMinor: 0n,
      eligibleMinor: 0n,
      waitingMinor: 0n,
      alreadySentMaxMinor: earned,
    });

    actAs(admin);
    const record = (amountMinor: bigint, reference: string, alreadySent = true) =>
      recordPayout({
        ledgerAccountId: seller.id,
        amountRupees: Number(amountMinor) / 100,
        reference,
        alreadySent,
      });
    expect((await record(earned, "utr-late", false))?.serverError).toContain("already sent");
    expect((await record(earned + 1n, "utr-late"))?.serverError).toContain("exceeds");
    expect((await record(earned, "utr-late"))?.serverError).toBeUndefined();
    expect(await positionAt(seller.id, new Date())).toMatchObject({
      balanceMinor: -earned,
      alreadySentMaxMinor: 0n,
    });
    expect((await record(1n, "utr-more"))?.serverError).toContain("exceeds");
  });

  it("leaves out a sale that is being refunded", async () => {
    const { learner, item, account } = await soldCourse();
    await askRefund(learner, item.id);
    expect((await positionAt(account.id, inDays(46))).eligibleMinor).toBe(0n);
  });

  it("makes a mentor wait for nothing", async () => {
    const { profile } = await boughtProject();
    const [mentor, revenue] = await Promise.all([
      db.ledgerAccount.create({
        data: { ownerKind: "MENTOR", kind: "EARNINGS_PAYABLE", mentorProfileId: profile.id },
      }),
      db.ledgerAccount.create({ data: { ownerKind: "PLATFORM", kind: "PLATFORM_REVENUE" } }),
    ]);
    await db.ledgerTransaction.create({
      data: {
        kind: "ADJUSTMENT",
        idempotencyKey: "test:mentor",
        entries: {
          create: [
            { accountId: revenue.id, direction: "DEBIT", amountMinor: 10_000n },
            { accountId: mentor.id, direction: "CREDIT", amountMinor: 10_000n },
          ],
        },
      },
    });
    const admin = await createUser({ role: "admin" });
    expect((await pay(admin, mentor.id, 10_000n, "utr-mentor"))?.serverError).toBeUndefined();
  });
});

describe("the database", () => {
  it("refuses to move a decided dispute, to delete one, and to void an invoice", async () => {
    const { paymentRef } = await soldCourse();
    await deliver(disputeEvent("lost", paymentRef));
    const { id } = await onlyDispute();
    await expect(
      db.paymentDispute.update({
        where: { id },
        data: { status: "OPEN", decidedAt: null, settledAt: null },
      }),
    ).rejects.toThrow();
    await expect(db.paymentDispute.delete({ where: { id } })).rejects.toThrow();
    const invoice = await db.invoice.findFirstOrThrow({ where: { kind: { not: "CREDIT_NOTE" } } });
    await expect(
      db.invoice.update({ where: { id: invoice.id }, data: { voidedAt: new Date() } }),
    ).rejects.toThrow();
  });
});
