import { afterEach, describe, expect, it, vi } from "vitest";

import { recordKickoffOutcome } from "@/actions/kickoff";
import { cancelKickoff, replaceMentor, rescheduleKickoff } from "@/actions/mentor";
import { reviewStepSubmission, submitStep } from "@/actions/project-work";
import {
  decideRefund,
  nameProviderRefund,
  requestRefund,
  settleFailedRefund,
} from "@/actions/refunds";
import { issueInvoice } from "@/lib/commerce/invoices";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, saleRecipe } from "@/lib/commerce/ledger-recipes";
import { projectRefund, refundStateSelect } from "@/lib/commerce/project-refund";
import { sweepStuckRefunds } from "@/lib/commerce/refunds";
import { db } from "@/lib/db";
import { reviewDueAt } from "@/lib/learning/due-dates";
import type { KickoffOutcome } from "@/lib/validation/mentor";

import { deliverWebhook } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import { boughtProject, createUser, TEST_SETTINGS, withoutGuards } from "./support/fixtures";
import { actAs } from "./support/session";

/** A project stopped by the student: all, half or nothing back, and what a missed kickoff does to it. */

afterEach(() => vi.restoreAllMocks());

const DAY = 86_400_000;
const PAID = 118_000n;
const HALF = 59_000n;
const inDays = (days: number) => new Date(Date.now() + days * DAY);

/** A project sold, posted and invoiced, whose kickoff was (or is) `kickoffIn` days from now. */
async function sold(kickoffIn = -2) {
  const startedAt = inDays(Math.min(-9, kickoffIn - 7));
  const ctx = await boughtProject({
    run: {
      status: "IN_PROGRESS",
      startedAt,
      mentorKickoffAt: inDays(kickoffIn),
      dueAt: inDays(kickoffIn + 14),
    },
  });
  await db.mentorAssignment.update({
    where: { id: ctx.assignment.id },
    data: { assignedAt: startedAt },
  });
  const payment = await db.payment.findFirstOrThrow({ where: { orderId: ctx.item.orderId } });
  await db.$transaction(async (tx) => {
    await postLedgerTransaction(tx, {
      kind: "SALE",
      idempotencyKey: ledgerKeys.sale(ctx.item.id),
      currency: "INR",
      lines: saleRecipe(ctx.item),
      orderItemId: ctx.item.id,
      paymentId: payment.id,
      memo: "Sale",
    });
    await issueInvoice(tx, {
      target: { orderId: ctx.item.orderId },
      paymentId: payment.id,
      currency: "INR",
      buyer: {
        name: ctx.learner.name,
        address: null,
        gstin: null,
        stateCode: TEST_SETTINGS.sellerStateCode,
      },
      lines: [
        {
          orderItemId: ctx.item.id,
          description: ctx.item.title,
          quantity: 1,
          totalMinor: ctx.item.totalMinor,
          taxMinor: ctx.item.taxMinor,
          taxRateBps: ctx.item.taxRateBps,
        },
      ],
    });
  });
  return { ...ctx, id: ctx.projectRun.id };
}
type Sold = Awaited<ReturnType<typeof sold>>;

const run = (ctx: Sold) => db.projectRun.findUniqueOrThrow({ where: { id: ctx.id } });
const share = async (ctx: Sold) =>
  projectRefund(
    await db.projectRun.findUniqueOrThrow({
      where: { id: ctx.id },
      select: refundStateSelect,
    }),
    new Date(),
  ).share;

const ask = (ctx: Sold, expectedMinor?: string) => {
  actAs(ctx.learner);
  return requestRefund({ orderItemId: ctx.item.id, expectedMinor });
};
const latestRefund = (ctx: Sold) =>
  db.refund.findFirstOrThrow({
    where: { orderItemId: ctx.item.id },
    // A new attempt keeps the moment of asking, so the newest row is told by its id.
    orderBy: { id: "desc" },
  });
const settle = (ctx: Sold, refundId: string, step: "RETRY" | "CLOSE") => {
  actAs(ctx.admin);
  return settleFailedRefund({ refundId, step });
};
const nameRefund = (ctx: Sold, refundId: string, providerRefundRef: string, as: "OWED" | "OTHER") => {
  actAs(ctx.admin);
  return nameProviderRefund({ refundId, providerRefundRef, as });
};
/** A half that was approved while Razorpay already showed a dashboard refund of `amountMinor`. */
async function stoppedBy(amountMinor: bigint) {
  const ctx = await sold();
  await ask(ctx);
  const { id } = await latestRefund(ctx);
  const ref = fakeProvider.refundInDashboard(`pay_${ctx.item.id}`, amountMinor);
  expect((await approve(ctx, id))?.serverError).toContain("more refunded");
  return { ctx, id, ref };
}
const told = (userId: string, title: string) => db.notification.count({ where: { userId, title } });
const approve = (ctx: Sold, refundId: string) => {
  actAs(ctx.admin);
  return decideRefund({ refundId, decision: "APPROVED" });
};
async function refunded(ctx: Sold) {
  expect((await ask(ctx))?.serverError).toBeUndefined();
  const { id } = await latestRefund(ctx);
  expect((await approve(ctx, id))?.serverError).toBeUndefined();
  return latestRefund(ctx);
}

const report = (ctx: Sold, by: "mentor" | "admin", outcome: KickoffOutcome) => {
  actAs(ctx[by]);
  return recordKickoffOutcome({ projectRunId: ctx.id, outcome });
};
const newTime = (ctx: Sold, by: "mentor" | "admin", when: number | Date) => {
  actAs(ctx[by]);
  const kickoffAt = typeof when === "number" ? inDays(when) : when;
  return rescheduleKickoff({ projectRunId: ctx.id, kickoffAt });
};
/** Lets the time of the kickoff pass. */
const passKickoff = (ctx: Sold) =>
  db.projectRun.update({ where: { id: ctx.id }, data: { mentorKickoffAt: inDays(-0.1) } });

const handIn = (ctx: Sold) => {
  actAs(ctx.learner);
  return submitStep({
    projectRunId: ctx.id,
    projectStepId: ctx.projectStep.id,
    notes: "Here is my work.",
  });
};
async function review(ctx: Sold) {
  const open = await db.projectReview.findFirstOrThrow({
    where: { projectRunId: ctx.id, status: "PENDING" },
  });
  actAs(ctx.mentor);
  return reviewStepSubmission({
    projectReviewId: open.id,
    decision: "CHANGES_REQUESTED",
    summary: "Read it end to end against the rubric.",
  });
}

/** Credit minus debit of every posting for the item, per kind of account. */
async function books(ctx: Sold) {
  const entries = await db.ledgerEntry.findMany({
    where: { transaction: { orderItemId: ctx.item.id } },
    include: { account: { select: { kind: true } } },
  });
  const net: Record<string, bigint> = {};
  for (const e of entries) {
    net[e.account.kind] =
      (net[e.account.kind] ?? 0n) + (e.direction === "CREDIT" ? e.amountMinor : -e.amountMinor);
  }
  return net;
}
/** What the sale posted, and exactly half of it. */
const WHOLE_SALE = {
  GATEWAY_CLEARING: -PAID,
  TAX_PAYABLE: 18_000n,
  PLATFORM_REVENUE: 11_110n,
  EARNINGS_PAYABLE: 88_890n,
};
const HALF_SALE = {
  GATEWAY_CLEARING: -HALF,
  TAX_PAYABLE: 9_000n,
  PLATFORM_REVENUE: 5_555n,
  EARNINGS_PAYABLE: 44_445n,
};
const NOTHING = {
  GATEWAY_CLEARING: 0n,
  TAX_PAYABLE: 0n,
  PLATFORM_REVENUE: 0n,
  EARNINGS_PAYABLE: 0n,
};

const refundEvent = (
  ctx: Sold,
  name: "processed" | "failed",
  refund: { id: string; providerRefundRef: string | null },
) => ({
  event: `refund.${name}`,
  payload: {
    refund: {
      entity: {
        id: refund.providerRefundRef,
        payment_id: `pay_${ctx.item.id}`,
        status: name,
        notes: { refundId: refund.id },
      },
    },
  },
});
const lostDispute = (ctx: Sold, amount: bigint) => ({
  event: "payment.dispute.lost",
  created_at: Math.floor(Date.now() / 1000),
  payload: {
    dispute: {
      entity: {
        id: `disp_${ctx.item.id}`,
        payment_id: `pay_${ctx.item.id}`,
        amount: Number(amount),
        amount_deducted: Number(amount),
        currency: "INR",
        status: "lost",
        phase: "chargeback",
      },
    },
  },
});

describe("what a stopped project gives back", () => {
  it("everything before the kickoff", async () => {
    const ctx = await sold(2);
    const refund = await refunded(ctx);
    expect(refund).toMatchObject({
      status: "PROCESSED",
      kind: "ITEM",
      amountMinor: PAID,
      reason: "PRE_KICKOFF",
    });
    expect(await books(ctx)).toEqual(NOTHING);
    expect((await run(ctx)).status).toBe("REFUNDED");
    expect((await db.order.findUniqueOrThrow({ where: { id: ctx.item.orderId } })).status).toBe(
      "REFUNDED",
    );
  });

  it("half after it: the project ends, and books, order and credit note show half", async () => {
    const ctx = await sold();
    const refund = await refunded(ctx);
    expect(refund).toMatchObject({
      status: "PROCESSED",
      kind: "PARTIAL",
      amountMinor: HALF,
      reason: "STARTED_NOT_REVIEWED",
    });
    expect(await books(ctx)).toEqual(HALF_SALE);
    expect((await run(ctx)).status).toBe("REFUNDED");
    expect(
      await db.mentorAssignment.count({ where: { projectRunId: ctx.id, unassignedAt: null } }),
    ).toBe(0);
    expect((await db.order.findUniqueOrThrow({ where: { id: ctx.item.orderId } })).status).toBe(
      "PARTIALLY_REFUNDED",
    );
    const note = await db.invoice.findFirstOrThrow({
      where: { refundId: refund.id },
      include: { lines: true },
    });
    expect(note).toMatchObject({
      kind: "CREDIT_NOTE",
      totalMinor: HALF,
      taxableMinor: 50_000n,
      cgstMinor: 4_500n,
      sgstMinor: 4_500n,
      igstMinor: 0n,
    });
    expect(note.lines).toHaveLength(1);
    expect(note.lines[0]).toMatchObject({ totalMinor: HALF, taxMinor: 9_000n });
    // The other half is never refunded.
    expect((await ask(ctx))?.serverError).toBeDefined();
    expect(await db.refund.count()).toBe(1);
  });

  it("nothing after the first review, and a self-check is not one", async () => {
    const ctx = await sold();
    await withoutGuards((tx) =>
      tx.projectStep.update({
        where: { id: ctx.projectStep.id },
        data: { isReviewCheckpoint: false },
      }),
    );
    expect((await handIn(ctx))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("HALF");
    await withoutGuards((tx) =>
      tx.projectStep.update({
        where: { id: ctx.projectStep.id },
        data: { isReviewCheckpoint: true },
      }),
    );
    expect((await handIn(ctx))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("HALF");
    expect((await review(ctx))?.serverError).toBeUndefined();
    expect((await ask(ctx))?.serverError).toContain("first review");
    expect(await db.refund.count()).toBe(0);
  });

  it("does not let a review slip in between the request and the decision", async () => {
    const ctx = await sold();
    await handIn(ctx);
    expect((await ask(ctx))?.serverError).toBeUndefined();
    expect((await review(ctx))?.serverError).toContain("refund open");
    const { id } = await latestRefund(ctx);
    expect((await approve(ctx, id))?.serverError).toBeUndefined();
    expect(await latestRefund(ctx)).toMatchObject({ status: "PROCESSED", amountMinor: HALF });
  });

  it("requests nothing when the amount shown is no longer the amount", async () => {
    const ctx = await sold();
    expect((await ask(ctx, PAID.toString()))?.serverError).toContain("has changed");
    expect(await db.refund.count()).toBe(0);
    expect((await ask(ctx, HALF.toString()))?.serverError).toBeUndefined();
  });

  it("is asked, approved and paid once, however often each is clicked", async () => {
    const ctx = await sold();
    const asked = await Promise.all([ask(ctx), ask(ctx)]);
    expect(asked.filter((r) => r?.serverError)).toHaveLength(1);
    const { id } = await latestRefund(ctx);
    const approved = await Promise.all([approve(ctx, id), approve(ctx, id)]);
    expect(approved.filter((r) => r?.serverError)).toHaveLength(1);
    expect(fakeProvider.refundCalls).toBe(1);
    const refund = await latestRefund(ctx);
    for (const n of [1, 2]) {
      await deliverWebhook(refundEvent(ctx, "processed", refund), `evt_half_processed_${n}`);
    }
    expect(await books(ctx)).toEqual(HALF_SALE);
    expect(await db.invoice.count({ where: { kind: "CREDIT_NOTE" } })).toBe(1);
  });
});

describe("a half refund that goes wrong", () => {
  it("is finished by the sweeper after a timeout, for the same half", async () => {
    const ctx = await sold();
    await ask(ctx);
    const { id } = await latestRefund(ctx);
    fakeProvider.refundBehaviour = "timeout";
    expect((await approve(ctx, id))?.data?.status).toBe("pending");
    expect(await books(ctx)).toEqual(WHOLE_SALE);
    fakeProvider.refundBehaviour = "accept";
    await db.refund.update({ where: { id }, data: { decidedAt: inDays(-1) } });
    expect(await sweepStuckRefunds()).toMatchObject({ processed: 1 });
    expect(await books(ctx)).toEqual(HALF_SALE);
  });

  it("stays owed when the provider refuses, and goes out as it was asked for", async () => {
    const ctx = await sold();
    await handIn(ctx);
    await ask(ctx);
    const first = await latestRefund(ctx);
    fakeProvider.refundBehaviour = "reject";
    expect((await approve(ctx, (await latestRefund(ctx)).id))?.serverError).toContain("declined");
    expect(await books(ctx)).toEqual(WHOLE_SALE);
    expect(await told(ctx.learner.id, "Your refund has not gone out yet")).toBe(1);
    expect(await told(ctx.admin.id, "A refund did not go out")).toBe(1);
    // The project waits, as for an open request, and nothing can take the half away.
    expect((await review(ctx))?.serverError).toContain("refund open");
    expect((await ask(ctx))?.serverError).toContain("already open");

    fakeProvider.refundBehaviour = "accept";
    const again = await Promise.all([
      settle(ctx, first.id, "RETRY"),
      settle(ctx, first.id, "RETRY"),
    ]);
    expect(again.filter((r) => r?.serverError)).toHaveLength(1);
    const second = await latestRefund(ctx);
    expect(second.id).not.toBe(first.id);
    expect(second).toMatchObject({
      status: "PROCESSED",
      amountMinor: HALF,
      kind: "PARTIAL",
      reason: "STARTED_NOT_REVIEWED",
      createdAt: first.createdAt,
    });
    expect(await db.refund.count()).toBe(2);
    expect(await books(ctx)).toEqual(HALF_SALE);
  });

  it("is closed by staff when the student keeps the project, which then goes on", async () => {
    // Started long before the refund, so that the days since could make it a full one.
    const ctx = await sold(-12);
    const refund = await refunded(ctx);
    await deliverWebhook(refundEvent(ctx, "failed", refund), "evt_half_failed_closed");
    await db.refund.update({ where: { id: refund.id }, data: { processedAt: inDays(-9) } });
    await db.mentorAssignment.update({
      where: { id: ctx.assignment.id },
      data: { unassignedAt: inDays(-8) },
    });
    expect((await settle(ctx, refund.id, "CLOSE"))?.serverError).toBeUndefined();
    // The days the refund took do not count as days without a mentor.
    expect(await share(ctx)).toBe("HALF");
    expect((await handIn(ctx))?.serverError).toBeUndefined();
    expect((await settle(ctx, refund.id, "RETRY"))?.serverError).toContain("already settled");
  });

  it("gives back the days a review was late before the request, also after the refund ended it", async () => {
    const ctx = await sold(-10);
    const { dueAt } = await run(ctx);
    await handIn(ctx);
    await db.projectReview.updateMany({
      where: { projectRunId: ctx.id },
      data: { dueAt: reviewDueAt(inDays(-8)) },
    });
    await ask(ctx);
    const { id } = await latestRefund(ctx);
    await db.refund.update({ where: { id }, data: { createdAt: inDays(-4) } });
    expect((await approve(ctx, id))?.serverError).toBeUndefined();
    await deliverWebhook(refundEvent(ctx, "failed", await latestRefund(ctx)), "evt_failed_late_review");
    expect((await settle(ctx, id, "CLOSE"))?.serverError).toBeUndefined();
    // One day late when the student asked, then four on hold.
    expect(((await run(ctx)).dueAt!.getTime() - dueAt!.getTime()) / DAY).toBe(5);
  });

  it("counts the days without a mentor from the closing also after a refused retry", async () => {
    // Started long before the refund, so that the days since could make it a full one.
    const ctx = await sold(-12);
    const refund = await refunded(ctx);
    await deliverWebhook(refundEvent(ctx, "failed", refund), "evt_half_failed_twice");
    await db.refund.update({ where: { id: refund.id }, data: { processedAt: inDays(-9) } });
    await db.mentorAssignment.update({
      where: { id: ctx.assignment.id },
      data: { unassignedAt: inDays(-8) },
    });
    fakeProvider.refundBehaviour = "reject";
    expect((await settle(ctx, refund.id, "RETRY"))?.serverError).toContain("did not go out");
    expect((await settle(ctx, (await latestRefund(ctx)).id, "CLOSE"))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("HALF");
  });

  it("is not reversed a second time when it is paid after the bank took the sale back", async () => {
    const ctx = await sold();
    const refund = await refunded(ctx);
    await deliverWebhook(refundEvent(ctx, "failed", refund), "evt_half_failed_then_lost");
    await deliverWebhook(lostDispute(ctx, PAID), "evt_lost_after_failed");
    expect(await books(ctx)).toEqual(NOTHING);
    const late = { id: refund.id, providerRefundRef: "rfnd_late" };
    vi.spyOn(fakeProvider, "findRefund").mockResolvedValueOnce(null);
    await deliverWebhook(refundEvent(ctx, "processed", late), "evt_late_after_loss");
    expect(await books(ctx)).toEqual(NOTHING);
    expect(await told(ctx.admin.id, "A customer may have been refunded twice")).toBe(1);
  });

  it("is finished, not sent again, when the money went out after we marked it failed", async () => {
    for (const how of ["webhook", "retry"] as const) {
      const ctx = await sold();
      await ask(ctx);
      const { id } = await latestRefund(ctx);
      await db.refund.update({ where: { id }, data: { status: "FAILED", decidedAt: new Date() } });
      const sent = await fakeProvider.refund({
        providerPaymentRef: `pay_${ctx.item.id}`,
        amountMinor: HALF,
        refundId: id,
      });
      const calls = fakeProvider.refundCalls;
      if (how === "webhook") {
        const event = refundEvent(ctx, "processed", { id, providerRefundRef: sent.providerRefundRef });
        for (const n of [1, 2]) await deliverWebhook(event, `evt_late_processed_${n}`);
      } else {
        expect((await settle(ctx, id, "RETRY"))?.data?.status).toBe("processed");
      }
      expect(fakeProvider.refundCalls).toBe(calls);
      expect(await latestRefund(ctx)).toMatchObject({
        status: "PROCESSED",
        providerRefundRef: sent.providerRefundRef,
      });
      expect(await books(ctx)).toEqual(HALF_SALE);
      expect(await told(ctx.admin.id, "A customer may have been refunded twice")).toBe(0);
    }
  });

  it("tells staff when a failed refund is paid after a newer one took its place", async () => {
    const ctx = await sold();
    await ask(ctx);
    const first = await latestRefund(ctx);
    fakeProvider.refundBehaviour = "reject";
    await approve(ctx, first.id);
    fakeProvider.refundBehaviour = "accept";
    await settle(ctx, first.id, "RETRY");
    await deliverWebhook(
      refundEvent(ctx, "processed", { id: first.id, providerRefundRef: "rfnd_late" }),
      "evt_paid_twice",
    );
    expect(await told(ctx.admin.id, "A customer may have been refunded twice")).toBe(1);
    expect(await books(ctx)).toEqual(HALF_SALE);
  });

  it("is not sent while Razorpay shows more refunded than our books", async () => {
    const ctx = await sold();
    await ask(ctx);
    fakeProvider.refundInDashboard(`pay_${ctx.item.id}`, 100n);
    const { id } = await latestRefund(ctx);
    expect((await approve(ctx, id))?.serverError).toContain("more refunded");
    expect(fakeProvider.refundCalls).toBe(0);
    expect(await latestRefund(ctx)).toMatchObject({ status: "FAILED", failureClosedAt: null });
    expect(await told(ctx.admin.id, "A refund did not go out")).toBe(1);
  });

  it("that fails at the bank later puts back exactly the half it took", async () => {
    const ctx = await sold();
    const refund = await refunded(ctx);
    for (const n of [1, 2]) {
      await deliverWebhook(refundEvent(ctx, "failed", refund), `evt_half_failed_${n}`);
    }
    expect(await books(ctx)).toEqual(WHOLE_SALE);
    expect((await run(ctx)).status).toBe("IN_PROGRESS");
    expect(await db.order.findUniqueOrThrow({ where: { id: ctx.item.orderId } })).toMatchObject({
      status: "PAID",
    });
    expect(await db.invoice.count({ where: { kind: "CREDIT_NOTE", voidedAt: null } })).toBe(0);
    // More than 7 days without a mentor would be a full refund. The half that failed stays a half.
    await db.mentorAssignment.update({
      where: { id: ctx.assignment.id },
      data: { unassignedAt: inDays(-8) },
    });
    expect((await ask(ctx))?.serverError).toContain("already open");
    expect((await settle(ctx, refund.id, "RETRY"))?.serverError).toBeUndefined();
    expect(await latestRefund(ctx)).toMatchObject({ status: "PROCESSED", amountMinor: HALF });
    expect(await books(ctx)).toEqual(HALF_SALE);
  });

  it("a full refund from before the kickoff stays full when it fails after it", async () => {
    const ctx = await sold(2);
    const refund = await refunded(ctx);
    await deliverWebhook(refundEvent(ctx, "failed", refund), "evt_full_failed");
    await passKickoff(ctx);
    expect((await settle(ctx, refund.id, "RETRY"))?.serverError).toBeUndefined();
    expect(await latestRefund(ctx)).toMatchObject({ status: "PROCESSED", amountMinor: PAID });
    expect(await books(ctx)).toEqual(NOTHING);
  });

  it("a dispute lost afterwards takes back the other half, once", async () => {
    const ctx = await sold();
    const refund = await refunded(ctx);
    for (const n of [1, 2]) await deliverWebhook(lostDispute(ctx, HALF), `evt_half_lost_${n}`);
    expect(await books(ctx)).toEqual(NOTHING);
    expect((await db.order.findUniqueOrThrow({ where: { id: ctx.item.orderId } })).status).toBe(
      "REFUNDED",
    );
    const notes = await db.invoice.findMany({ where: { kind: "CREDIT_NOTE" } });
    expect(notes.map((n) => n.totalMinor)).toEqual([HALF, HALF]);

    // The refund fails after all: its half is owed again, and the project does not come back.
    await deliverWebhook(refundEvent(ctx, "failed", refund), "evt_half_failed_after_loss");
    expect(await books(ctx)).toEqual(HALF_SALE);
    expect((await run(ctx)).status).toBe("REFUNDED");
    expect((await ask(ctx))?.serverError).toBeDefined();
    // Staff are told what is owed, and can only send it.
    expect(await told(ctx.admin.id, "A refund did not go out")).toBe(1);
    expect((await settle(ctx, refund.id, "CLOSE"))?.serverError).toContain("only be refunded");
    expect((await settle(ctx, refund.id, "RETRY"))?.serverError).toBeUndefined();
    expect(await books(ctx)).toEqual(NOTHING);
  });

  it("a dispute lost for all of the payment is left to staff", async () => {
    const ctx = await sold();
    await refunded(ctx);
    await deliverWebhook(lostDispute(ctx, PAID), "evt_half_overlost");
    expect((await db.paymentDispute.findFirstOrThrow()).staffReason).toBe("AMOUNT_DIFFERS");
    expect(await books(ctx)).toEqual(HALF_SALE);
  });
});

describe("a kickoff the mentor missed", () => {
  it("opens the full refund and stops the work until a new one is held", async () => {
    const ctx = await sold();
    await handIn(ctx);
    const { dueAt } = await run(ctx);
    expect(await share(ctx)).toBe("HALF");
    expect((await report(ctx, "admin", "MENTOR_ABSENT"))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("FULL");
    expect((await review(ctx))?.serverError).toContain("new kickoff");

    // The mentor sets the time, and the days lost come back: from two days ago to three ahead.
    expect((await newTime(ctx, "mentor", 3))?.serverError).toBeUndefined();
    const moved = await run(ctx);
    expect(moved.kickoffOutcome).toBeNull();
    const days = (moved.dueAt!.getTime() - dueAt!.getTime()) / DAY;
    expect(days).toBeGreaterThanOrEqual(5);
    expect(days).toBeLessThanOrEqual(6);
    expect(await share(ctx)).toBe("FULL");

    await passKickoff(ctx);
    expect(await share(ctx)).toBe("FULL");
    expect((await report(ctx, "mentor", "HELD"))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("HALF");
    expect((await review(ctx))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("NONE");
  });

  it("stays open when they miss the new one too, and staff can correct a wrong report", async () => {
    const ctx = await sold();
    await report(ctx, "admin", "MENTOR_ABSENT");
    await newTime(ctx, "admin", 1);
    await passKickoff(ctx);
    await report(ctx, "mentor", "HELD");
    expect(await share(ctx)).toBe("HALF");
    // The student wrote to support: nobody came.
    expect((await report(ctx, "admin", "MENTOR_ABSENT"))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("FULL");
    expect((await newTime(ctx, "mentor", 2))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("FULL");
  });

  it("is not for a mentor to report after a review, but staff still can", async () => {
    const ctx = await sold();
    await handIn(ctx);
    await review(ctx);
    expect((await report(ctx, "mentor", "MENTOR_ABSENT"))?.serverError).toContain("review has been given");
    expect(await share(ctx)).toBe("NONE");
    expect((await report(ctx, "admin", "MENTOR_ABSENT"))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("FULL");
  });

  it("was wrongly reported: staff correct it before the new call", async () => {
    for (const truth of ["HELD", "STUDENT_ABSENT"] as const) {
      const ctx = await sold();
      const before = await run(ctx);
      await report(ctx, "admin", "MENTOR_ABSENT");
      await newTime(ctx, "mentor", 3);
      expect((await report(ctx, "admin", truth))?.serverError).toBeUndefined();
      expect(await share(ctx)).toBe("HALF");
      const after = await run(ctx);
      expect(after.dueAt).toEqual(before.dueAt);
      expect(after).toMatchObject(
        truth === "HELD"
          ? { kickoffOutcome: "HELD", mentorKickoffAt: before.mentorKickoffAt }
          : { kickoffOutcome: null, studentMissedKickoffAt: before.mentorKickoffAt },
      );
    }
  });

  it("is refunded in full, and nothing can change the amount while the request is open", async () => {
    const ctx = await sold();
    await report(ctx, "admin", "MENTOR_ABSENT");
    expect((await ask(ctx))?.serverError).toBeUndefined();
    expect((await report(ctx, "admin", "HELD"))?.serverError).toContain("refund open");
    expect((await newTime(ctx, "mentor", 1))?.serverError).toContain("refund open");
    const { id } = await latestRefund(ctx);
    expect((await approve(ctx, id))?.serverError).toBeUndefined();
    expect(await latestRefund(ctx)).toMatchObject({
      amountMinor: PAID,
      reason: "MENTOR_MISSED_KICKOFF",
    });
    expect(await books(ctx)).toEqual(NOTHING);
  });

  it("can be held by another mentor instead, who needs a new time", async () => {
    const ctx = await sold();
    await report(ctx, "admin", "MENTOR_ABSENT");
    const next = await createUser();
    const profile = await db.mentorProfile.create({
      data: { userId: next.id, headline: "Other", status: "ACTIVE" },
    });
    const replace = (kickoffAt?: Date) => {
      actAs(ctx.admin);
      return replaceMentor({
        projectRunId: ctx.id,
        mentorProfileId: profile.id,
        reason: "UNRESPONSIVE",
        kickoffAt,
      });
    };
    expect((await replace())?.serverError).toContain("missed");
    expect((await replace(inDays(2)))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("FULL");
  });
});

describe("a kickoff the student missed", () => {
  it("gives one free new call and changes neither the refund nor the due date", async () => {
    const ctx = await sold();
    const { dueAt } = await run(ctx);
    expect((await report(ctx, "mentor", "STUDENT_ABSENT"))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("HALF");

    const at = inDays(2);
    const times = await Promise.all([newTime(ctx, "mentor", at), newTime(ctx, "mentor", at)]);
    expect(times.filter((r) => r?.serverError)).toHaveLength(1);
    expect(await share(ctx)).toBe("HALF");
    expect((await run(ctx)).dueAt).toEqual(dueAt);
    // The project has started, so work goes on meanwhile.
    expect((await handIn(ctx))?.serverError).toBeUndefined();

    await passKickoff(ctx);
    await report(ctx, "mentor", "STUDENT_ABSENT");
    expect((await newTime(ctx, "mentor", 3))?.serverError).toContain("already had");
    expect((await newTime(ctx, "admin", 3))?.serverError).toContain("already had");
    expect(await share(ctx)).toBe("HALF");
  });

  it("can be with a new mentor, for whom the due date and refund stay too", async () => {
    const ctx = await sold();
    await report(ctx, "mentor", "STUDENT_ABSENT");
    const user = await createUser();
    const profile = await db.mentorProfile.create({
      data: { userId: user.id, headline: "Other", status: "ACTIVE" },
    });
    const { dueAt } = await run(ctx);
    actAs(ctx.admin);
    const replaced = await replaceMentor({
      projectRunId: ctx.id,
      mentorProfileId: profile.id,
      reason: "UNAVAILABLE",
      kickoffAt: inDays(2),
    });
    expect(replaced?.serverError).toBeUndefined();
    expect((await run(ctx)).dueAt).toEqual(dueAt);
    expect(await share(ctx)).toBe("HALF");
  });

  it("does not reopen the refund when staff cancel the free call", async () => {
    const ctx = await sold();
    await report(ctx, "mentor", "STUDENT_ABSENT");
    await newTime(ctx, "mentor", 2);
    const kickoffAt = (await run(ctx)).mentorKickoffAt!;
    actAs(ctx.admin);
    expect((await cancelKickoff({ projectRunId: ctx.id, kickoffAt }))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("HALF");
    expect((await newTime(ctx, "mentor", 4))?.serverError).toBeUndefined();
  });

  it("was the mentor's absence after all: staff correct it before the new call", async () => {
    const ctx = await sold();
    const { dueAt } = await run(ctx);
    await report(ctx, "mentor", "STUDENT_ABSENT");
    await newTime(ctx, "mentor", 2);
    expect((await report(ctx, "mentor", "MENTOR_ABSENT"))?.serverError).toContain("time has come");
    expect((await report(ctx, "admin", "MENTOR_ABSENT"))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("FULL");
    expect((await run(ctx)).dueAt!.getTime()).toBeGreaterThan(dueAt!.getTime());
  });
});

describe("a refund that staff made in the Razorpay dashboard", () => {
  it("settles the one that is owed, once, when Razorpay confirms the exact amount", async () => {
    const { ctx, id, ref } = await stoppedBy(HALF);
    expect((await settle(ctx, id, "RETRY"))?.serverError).toContain("more refunded");
    const owed = await latestRefund(ctx);
    const paid = await Promise.all([
      nameRefund(ctx, owed.id, ref, "OWED"),
      nameRefund(ctx, owed.id, ref, "OWED"),
    ]);
    expect(paid.filter((r) => r?.serverError)).toHaveLength(1);
    expect(await latestRefund(ctx)).toMatchObject({ status: "PROCESSED", providerRefundRef: ref });
    expect(await books(ctx)).toEqual(HALF_SALE);
    expect(fakeProvider.refundCalls).toBe(0);
    expect(await db.auditLog.count({ where: { action: "refund.already_paid_back" } })).toBe(1);
  });

  it("is refused when it is unknown, of another payment, unfinished, another amount or used", async () => {
    const { ctx, id, ref } = await stoppedBy(100n);
    const other = await stoppedBy(HALF);
    const pending = fakeProvider.refundInDashboard(`pay_${ctx.item.id}`, HALF, "pending");
    const refusals = [
      ["rfnd_nothing", "no refund with this id"],
      [other.ref, "no refund with this id"],
      [pending, "not processed"],
      [ref, "is owed"],
    ] as const;
    for (const [named, why] of refusals) {
      expect((await nameRefund(ctx, id, named, "OWED"))?.serverError).toContain(why);
    }
    expect((await nameRefund(ctx, id, ref, "OTHER"))?.serverError).toBeUndefined();
    for (const as of ["OWED", "OTHER"] as const) {
      expect((await nameRefund(ctx, id, ref, as))?.serverError).toBeDefined();
    }
    expect(await books(ctx)).toEqual(WHOLE_SALE);
    actAs(ctx.learner);
    const student = await nameProviderRefund({ refundId: id, providerRefundRef: ref, as: "OWED" });
    expect(student?.serverError).toContain("Admin access");
  });

  it("for something else is recorded for good, and what is owed then goes out", async () => {
    const { ctx, id, ref } = await stoppedBy(100n);
    expect((await nameRefund(ctx, id, ref, "OTHER"))?.serverError).toBeUndefined();
    expect((await settle(ctx, id, "RETRY"))?.serverError).toBeUndefined();
    expect(await latestRefund(ctx)).toMatchObject({ status: "PROCESSED", amountMinor: HALF });
    expect(await books(ctx)).toEqual(HALF_SALE);
    await expect(db.externalRefund.deleteMany()).rejects.toThrow();
  });

  it("is not hidden by another refund of the payment that has not been sent", async () => {
    const ctx = await sold();
    await ask(ctx);
    const { id, paymentId } = await latestRefund(ctx);
    await db.refund.create({
      data: { paymentId, kind: "ORDER", amountMinor: HALF, reason: "OTHER", status: "PROCESSING", decidedAt: new Date() },
    });
    fakeProvider.refundInDashboard(`pay_${ctx.item.id}`, HALF);
    expect((await approve(ctx, id))?.serverError).toContain("more refunded");
    expect(fakeProvider.refundCalls).toBe(0);
  });
});

describe("a kickoff that a refund request kept from taking place", () => {
  it("gets a new time from staff once the request is rejected, and the full refund with it", async () => {
    const ctx = await sold(1);
    await ask(ctx);
    const { id } = await latestRefund(ctx);
    await db.refund.update({ where: { id }, data: { createdAt: inDays(-1) } });
    await passKickoff(ctx);
    actAs(ctx.admin);
    await decideRefund({ refundId: id, decision: "REJECTED", reason: "The rules give nothing back here." });
    expect((await newTime(ctx, "mentor", 3))?.serverError).toContain("Report what happened first");
    // The student could not join, so it is not their absence.
    expect((await report(ctx, "mentor", "STUDENT_ABSENT"))?.serverError).toContain("Nobody could join");
    expect((await newTime(ctx, "admin", 3))?.serverError).toBeUndefined();
    expect(await share(ctx)).toBe("FULL");
    expect((await run(ctx)).dueAt!.getTime()).toBeGreaterThan(inDays(16).getTime());
  });
});
