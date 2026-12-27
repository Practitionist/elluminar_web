import { describe, expect, it, vi } from "vitest";

import { decideRefund, requestRefund } from "@/actions/refunds";
import { executeRefund, sweepStuckRefunds } from "@/lib/commerce/refunds";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { sweepReminders } from "@/lib/reminders";

import { buy, deliverWebhook } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import { createCourse, createTenant, createUser, type TestUser } from "./support/fixtures";
import { actAs } from "./support/session";

/** A learner who bought one course and asked for a refund on it. */
async function refundRequested() {
  const { tenant } = await createTenant();
  const { course } = await createCourse(tenant.id, { priceMinor: 99_900n });
  const learner = await createUser();
  const admin = await createUser({ role: "admin" });
  const order = await buy(learner, [course.id]);
  const item = await db.orderItem.findFirstOrThrow({ where: { orderId: order.orderId } });

  actAs(learner);
  const requested = await requestRefund({ orderItemId: item.id });
  expect(requested?.serverError).toBeUndefined();
  const refund = await db.refund.findFirstOrThrow({ where: { orderItemId: item.id } });
  return { learner, admin, course, order, item, refund };
}

const approve = (admin: TestUser, refundId: string) => {
  actAs(admin);
  return decideRefund({ refundId, decision: "APPROVED" });
};

const openGrants = (orderItemId: string) =>
  db.enrollmentGrant.count({ where: { orderItemId, revokedAt: null } });

async function expectReversed(itemId: string, refundId: string) {
  expect((await db.refund.findUniqueOrThrow({ where: { id: refundId } })).status).toBe("PROCESSED");
  expect(await openGrants(itemId)).toBe(0);
  expect(await db.invoice.count({ where: { refundId, kind: "CREDIT_NOTE" } })).toBe(1);
  // One REFUND transaction mirroring the sale, so the item nets to zero on every account.
  expect(await db.ledgerTransaction.count({ where: { refundId, kind: "REFUND" } })).toBe(1);
  const net = await db.ledgerEntry.groupBy({
    by: ["accountId", "direction"],
    where: { transaction: { orderItemId: itemId } },
    _sum: { amountMinor: true },
  });
  const perAccount = new Map<string, bigint>();
  for (const row of net) {
    const amount = row._sum.amountMinor ?? 0n;
    perAccount.set(
      row.accountId,
      (perAccount.get(row.accountId) ?? 0n) + (row.direction === "CREDIT" ? amount : -amount),
    );
  }
  expect([...perAccount.values()].every((v) => v === 0n)).toBe(true);
}

async function expectUntouched(itemId: string, refundId: string) {
  expect(await openGrants(itemId)).toBe(1);
  expect(await db.invoice.count({ where: { refundId } })).toBe(0);
  expect(await db.ledgerTransaction.count({ where: { refundId } })).toBe(0);
}

describe("refund approval", () => {
  it("judges a course as of the request: work done later does not count, work done before does", async () => {
    const { admin, item, refund } = await refundRequested();
    const { enrollmentId, enrollment } = await db.enrollmentGrant.findFirstOrThrow({
      where: { orderItemId: item.id },
      include: { enrollment: { include: { course: { include: { lessons: true } } } } },
    });
    const lessonId = enrollment.course.lessons[0]!.id;
    const minutes = (n: number) => new Date(refund.createdAt.getTime() + n * 60_000);
    // The lesson was there before the learner asked.
    await db.lesson.update({ where: { id: lessonId }, data: { createdAt: minutes(-10) } });
    const progress = await db.lessonProgress.create({
      data: { enrollmentId, lessonId, status: "COMPLETED", completedAt: minutes(-1) },
    });
    const refused = await approve(admin, refund.id);
    expect(refused?.serverError).toContain("more than 30%");
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe(
      "REQUESTED",
    );
    expect(fakeProvider.refundCalls).toBe(0);

    await db.lessonProgress.update({
      where: { id: progress.id },
      data: { completedAt: minutes(1) },
    });
    expect((await approve(admin, refund.id))?.serverError).toBeUndefined();
  });

  it("emails the buyer once, also one who was banned since, and never one who was erased", async () => {
    const mail = vi.mocked(sendEmail);
    for (const [state, sent] of [
      [{ banned: true }, 1],
      [{ erasedAt: new Date() }, 0],
    ] as const) {
      const { learner, admin, refund } = await refundRequested();
      await db.user.update({ where: { id: learner.id }, data: state });
      mail.mockClear();
      expect((await approve(admin, refund.id))?.serverError).toBeUndefined();
      await sweepReminders();
      await sweepReminders();
      const mails = mail.mock.calls.filter(([m]) => m.to === learner.email);
      expect(mails.map(([m]) => m.kind)).toEqual(Array(sent).fill("payment"));
      expect(await db.notification.count({ where: { userId: learner.id, title: "Refund processed" } })).toBe(sent);
    }
  });

  it("two approvals of one refund reach the provider once", async () => {
    const { admin, item, refund } = await refundRequested();

    const results = await Promise.all([approve(admin, refund.id), approve(admin, refund.id)]);

    const errors = results.map((r) => r?.serverError).filter(Boolean);
    expect(errors).toEqual(["Refund not found or already decided."]);
    expect(fakeProvider.refundCalls).toBe(1);
    await expectReversed(item.id, refund.id);
  });

  it("a provider timeout leaves the refund in PROCESSING, and the sweeper finishes it", async () => {
    const { admin, item, refund } = await refundRequested();

    fakeProvider.refundBehaviour = "timeout";
    const result = await approve(admin, refund.id);
    // Not an error and not a success: the outcome at the provider is unknown.
    expect(result?.data?.status).toBe("pending");
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe(
      "PROCESSING",
    );
    await expectUntouched(item.id, refund.id);

    // Inside the grace period the sweeper leaves it to the action that owns it.
    fakeProvider.refundBehaviour = "accept";
    expect(await sweepStuckRefunds()).toMatchObject({ processed: 0 });

    await db.refund.update({
      where: { id: refund.id },
      data: { decidedAt: new Date(Date.now() - 11 * 60_000) },
    });
    expect(await sweepStuckRefunds()).toMatchObject({ processed: 1 });
    await expectReversed(item.id, refund.id);
  });

  it("a refusal by the provider fails the refund and reverses nothing", async () => {
    const { admin, item, refund } = await refundRequested();

    fakeProvider.refundBehaviour = "reject";
    const result = await approve(admin, refund.id);

    expect(result?.serverError).toMatch(/declined the refund/);
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe("FAILED");
    await expectUntouched(item.id, refund.id);
  });

  it("the refund.processed webhook completes a refund the action left half done", async () => {
    const { item, refund, order } = await refundRequested();

    // The action claimed the refund and the provider accepted it, then the
    // function died before the reversal committed.
    await db.refund.update({
      where: { id: refund.id },
      data: { status: "PROCESSING", decidedAt: new Date() },
    });
    const atProvider = await fakeProvider.refund({
      providerPaymentRef: order.providerPaymentRef,
      amountMinor: refund.amountMinor,
      refundId: refund.id,
    });

    const res = await deliverWebhook(
      {
        event: "refund.processed",
        payload: {
          refund: {
            entity: {
              id: atProvider.providerRefundRef,
              payment_id: order.providerPaymentRef,
              status: "processed",
              notes: { refundId: refund.id },
            },
          },
        },
      },
      "evt_refund_processed",
    );

    expect(res.status).toBe(200);
    await expectReversed(item.id, refund.id);
  });

  it("refund.failed after finalisation restores access and the sale, so a second refund nets to zero", async () => {
    const { learner, admin, item, refund, order } = await refundRequested();
    expect((await approve(admin, refund.id))?.serverError).toBeUndefined();
    await expectReversed(item.id, refund.id);
    const processed = await db.refund.findUniqueOrThrow({ where: { id: refund.id } });

    const failedEvent = {
      event: "refund.failed",
      payload: {
        refund: {
          entity: {
            id: processed.providerRefundRef,
            payment_id: order.providerPaymentRef,
            status: "failed",
            notes: { refundId: refund.id },
          },
        },
      },
    };
    expect((await deliverWebhook(failedEvent, "evt_refund_failed")).status).toBe(200);
    // A redelivery under a new id changes nothing.
    expect((await deliverWebhook(failedEvent, "evt_refund_failed_again")).status).toBe(200);

    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe("FAILED");
    expect(await openGrants(item.id)).toBe(1);
    expect(
      await db.ledgerTransaction.count({ where: { refundId: refund.id, kind: "ADJUSTMENT" } }),
    ).toBe(1);

    // The credit note keeps its row and number, and says that it counts for nothing.
    const voided = await db.invoice.findFirstOrThrow({ where: { refundId: refund.id } });
    expect(voided).toMatchObject({ kind: "CREDIT_NOTE", voidedAt: expect.any(Date) });

    // The item's ledger now equals the sale alone: cash, tax and earnings are owed again.
    const sumBy = async (where: object) => {
      const rows = await db.ledgerEntry.groupBy({
        by: ["accountId", "direction"],
        where,
        _sum: { amountMinor: true },
      });
      const out = new Map<string, bigint>();
      for (const r of rows) {
        const a = r._sum.amountMinor ?? 0n;
        out.set(r.accountId, (out.get(r.accountId) ?? 0n) + (r.direction === "CREDIT" ? a : -a));
      }
      return out;
    };
    const all = await sumBy({ transaction: { orderItemId: item.id } });
    const sale = await sumBy({ transaction: { orderItemId: item.id, kind: "SALE" } });
    for (const [account, amount] of sale) expect(all.get(account)).toBe(amount);

    // A second refund of the same item is allowed and reverses the sale exactly once more.
    actAs(learner);
    expect((await requestRefund({ orderItemId: item.id }))?.serverError).toBeUndefined();
    const second = await db.refund.findFirstOrThrow({
      where: { orderItemId: item.id, id: { not: refund.id } },
    });
    expect((await approve(admin, second.id))?.serverError).toBeUndefined();
    const live = await db.invoice.findMany({ where: { kind: "CREDIT_NOTE", voidedAt: null } });
    expect(live.map((note) => note.refundId)).toEqual([second.id]);
    const after = await sumBy({ transaction: { orderItemId: item.id } });
    expect([...after.values()].every((v) => v === 0n)).toBe(true);
  });

  it("a refund event naming our refund but another payment settles nothing", async () => {
    const { item, refund } = await refundRequested();
    await db.refund.update({
      where: { id: refund.id },
      data: { status: "PROCESSING", decidedAt: new Date() },
    });

    await deliverWebhook(
      {
        event: "refund.processed",
        payload: {
          refund: {
            entity: {
              id: "rfnd_unrelated",
              payment_id: "pay_unrelated",
              status: "processed",
              notes: { refundId: refund.id },
            },
          },
        },
      },
      "evt_refund_other_payment",
    );

    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe(
      "PROCESSING",
    );
    await expectUntouched(item.id, refund.id);
  });

  it("only one live refund can exist per order item", async () => {
    const { learner, item, refund } = await refundRequested();

    actAs(learner);
    const again = await requestRefund({ orderItemId: item.id });
    expect(again?.serverError).toBe("A refund request is already open for this item.");

    // And at the database, which is what holds when two requests race.
    await expect(
      db.refund.create({
        data: {
          paymentId: refund.paymentId,
          orderItemId: item.id,
          amountMinor: refund.amountMinor,
          reason: refund.reason,
          status: "REQUESTED",
        },
      }),
    ).rejects.toThrow();
  });
});

describe("refund idempotency conflicts (Razorpay 409)", () => {
  /** A refund an admin approved whose provider call never completed. */
  async function processing() {
    const ctx = await refundRequested();
    await db.refund.update({
      where: { id: ctx.refund.id },
      data: { status: "PROCESSING", decidedAt: new Date(Date.now() - 60 * 60_000) },
    });
    return ctx;
  }

  it("'still in progress' is an unknown outcome: the refund stays PROCESSING for the sweeper", async () => {
    const { item, refund } = await processing();
    fakeProvider.refundBehaviour = "conflict-in-progress";

    expect(await executeRefund(refund.id)).toEqual({ status: "pending" });
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe(
      "PROCESSING",
    );
    await expectUntouched(item.id, refund.id);
  });

  it("'already processed' with no refund at the provider is a refusal: FAILED, nothing reversed, not retried", async () => {
    const { item, refund } = await processing();
    fakeProvider.refundBehaviour = "conflict-processed";

    const result = await executeRefund(refund.id);
    expect(result.status).toBe("failed");
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe("FAILED");
    await expectUntouched(item.id, refund.id);

    // The sweeper only looks at PROCESSING, so it does not loop on it.
    const callsBefore = fakeProvider.refundCalls;
    await sweepStuckRefunds();
    expect(fakeProvider.refundCalls).toBe(callsBefore);
  });

  it("'already processed' when our earlier request did create the refund adopts it", async () => {
    const { item, order, refund } = await processing();
    // Our earlier request created it, but the first lookup misses it (the
    // provider's list lags) and the retry then hits the reused key.
    await fakeProvider.refund({
      providerPaymentRef: order.providerPaymentRef,
      amountMinor: refund.amountMinor,
      refundId: refund.id,
    });
    fakeProvider.refundLookupMisses = 1;
    fakeProvider.refundBehaviour = "conflict-processed";

    expect(await executeRefund(refund.id)).toEqual({ status: "processed" });
    await expectReversed(item.id, refund.id);
  });

  it("a refund that already exists at the provider is adopted by the sweeper, not requested again", async () => {
    const { item, order, refund } = await processing();
    await fakeProvider.refund({
      providerPaymentRef: order.providerPaymentRef,
      amountMinor: refund.amountMinor,
      refundId: refund.id,
    });
    expect(fakeProvider.refundCalls).toBe(1);

    const tally = await sweepStuckRefunds();
    expect(tally.processed).toBe(1);
    expect(fakeProvider.refundCalls).toBe(1);
    await expectReversed(item.id, refund.id);
  });
});
