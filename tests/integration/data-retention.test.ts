import { beforeEach, describe, expect, it, vi } from "vitest";

const bucket = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://storage.example.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
  return { remove: vi.fn(), upload: vi.fn() };
});
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ storage: { from: () => bucket } }),
}));

import { db } from "@/lib/db";
import { generateReport, isReportDeleted } from "@/lib/enterprise/reports";
import { runDailyMaintenance } from "@/lib/maintenance";
import { RETENTION } from "@/lib/retention";

import { buy, deliverWebhook } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import { createCourse, createTenant, createUser } from "./support/fixtures";

/** What the daily job deletes because its time is over. The times: src/lib/retention.ts. */

const DAY = 86_400_000;
const later = (days: number) => new Date(Date.now() + days * DAY);

beforeEach(() => {
  vi.clearAllMocks();
  bucket.remove.mockResolvedValue({ error: null });
  bucket.upload.mockResolvedValue({ error: null });
});

async function daily(now: Date) {
  const { results, failedSteps } = await runDailyMaintenance(now);
  expect(failedSteps).toEqual([]);
  return results;
}

describe("messages from the payment provider", () => {
  const after = later(RETENTION.paymentMessages.days + 1);

  /** A paid course whose message was handled. */
  async function paid(eventId: string) {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const buyer = await createUser();
    const bought = await buy(buyer, [course.id]);
    const response = await deliverWebhook(fakeProvider.orderPaidEvent(bought.providerOrderRef), eventId);
    expect(response.status).toBe(200);
    const payment = await db.payment.findFirstOrThrow({ where: { orderId: bought.orderId } });
    return { buyer, payment, orderId: bought.orderId, eventId };
  }
  const event = (eventRef: string) =>
    db.webhookEvent.findUniqueOrThrow({ where: { provider_eventRef: { provider: "RAZORPAY", eventRef } } });

  it("lose their text after the time, and nothing else: the payment, the books and the event stay", async () => {
    const { payment, eventId } = await paid("evt_old");
    const before = await event(eventId);
    expect(before.rawBody).not.toBe("");
    const entries = await db.ledgerEntry.count();

    expect(await daily(later(RETENTION.paymentMessages.days - 1))).toMatchObject({ paymentMessagesEmptied: 0 });
    expect(await daily(after)).toMatchObject({ paymentMessagesEmptied: 1, paymentMessagesHeld: 0 });

    expect(await event(eventId)).toEqual({ ...before, rawBody: "" });
    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toEqual(payment);
    expect(await db.ledgerEntry.count()).toBe(entries);
    // Safe to run twice.
    expect(await daily(after)).toMatchObject({ paymentMessagesEmptied: 0 });
  });

  it("an emptied message that arrives again changes nothing", async () => {
    const { payment, eventId } = await paid("evt_again");
    await daily(after);
    const order = await db.payment.findUniqueOrThrow({ where: { id: payment.id } });
    const response = await deliverWebhook(fakeProvider.orderPaidEvent(order.providerOrderRef!), eventId);
    expect(await response.json()).toMatchObject({ deduped: true });
    expect((await event(eventId)).rawBody).toBe("");
  });

  it("keep it while a refund, a dispute or a complaint of the buyer is open, without holding back others", async () => {
    const refunded = await paid("evt_refund");
    const disputed = await paid("evt_dispute");
    const complaining = await paid("evt_complaint");
    const settled = await paid("evt_settled");
    const refund = await db.refund.create({
      data: {
        paymentId: refunded.payment.id,
        amountMinor: 100n,
        currency: "INR",
        reason: "OTHER",
        requestedById: refunded.buyer.id,
      },
    });
    const dispute = await db.paymentDispute.create({
      data: {
        provider: "RAZORPAY",
        mode: "TEST",
        providerDisputeRef: "disp_1",
        providerPaymentRef: disputed.payment.providerPaymentRef!,
        paymentId: disputed.payment.id,
        status: "OPEN",
        amountMinor: 100n,
        currency: "INR",
        lastEventAt: new Date(),
      },
    });
    const complaint = await db.complaint.create({
      data: {
        number: "C-TEST-1",
        kind: "PURCHASE",
        userId: complaining.buyer.id,
        name: "A",
        email: complaining.buyer.email,
        text: "Money",
        acknowledgeBy: later(2),
        resolveBy: later(30),
      },
    });

    expect(await daily(after)).toMatchObject({ paymentMessagesEmptied: 1, paymentMessagesHeld: 3 });
    expect((await event(settled.eventId)).rawBody).toBe("");
    for (const { eventId } of [refunded, disputed, complaining]) {
      expect((await event(eventId)).rawBody).not.toBe("");
    }

    await db.refund.update({ where: { id: refund.id }, data: { status: "REJECTED", decidedAt: new Date() } });
    await db.paymentDispute.update({ where: { id: dispute.id }, data: { status: "WON", decidedAt: new Date() } });
    await db.complaint.update({
      where: { id: complaint.id },
      data: {
        status: "CLOSED",
        acknowledgedAt: later(1),
        answer: "Done",
        closedAt: later(150),
        closedById: (await createUser({ role: "admin" })).id,
      },
    });
    expect(await daily(after)).toMatchObject({ paymentMessagesEmptied: 3, paymentMessagesHeld: 0 });
  });

  it("one that failed keeps its text, because it can only be repeated from it", async () => {
    const { eventId } = await paid("evt_failed");
    await db.webhookEvent.updateMany({ where: { eventRef: eventId }, data: { status: "FAILED", error: "PERMANENT: x" } });
    await daily(after);
    expect((await event(eventId)).rawBody).not.toBe("");
  });
});

describe("report files of a college", () => {
  const after = later(RETENTION.reportFiles.days + 1);

  async function report() {
    const { tenant, owner } = await createTenant({ type: "COMPANY" });
    const { id } = await db.reportExport.create({
      data: { organizationId: tenant.id, kind: "COMPLETION", requestedById: owner.id },
    });
    return (await generateReport(id))!;
  }
  const read = (id: string) => db.reportExport.findUniqueOrThrow({ where: { id } });

  it("are deleted from storage with their record, and the report says so", async () => {
    const made = await report();
    const file = await db.mediaAsset.findUniqueOrThrow({ where: { id: made.fileAssetId! } });

    await daily(later(RETENTION.reportFiles.days - 1));
    expect(bucket.remove).not.toHaveBeenCalled();
    expect(isReportDeleted(await read(made.id))).toBe(false);

    expect(await daily(after)).toMatchObject({ reportFilesDeleted: 1, unfinishedUploadsCleared: 1 });
    expect(bucket.remove).toHaveBeenCalledWith([file.path]);
    expect(await db.mediaAsset.count()).toBe(0);
    expect(isReportDeleted(await read(made.id))).toBe(true);
    expect(await daily(after)).toMatchObject({ reportFilesDeleted: 0, unfinishedUploadsCleared: 0 });
  });

  it("are tried again the next day when storage fails", async () => {
    await report();
    bucket.remove.mockResolvedValueOnce({ error: { message: "down" } });
    expect((await runDailyMaintenance(after)).failedSteps).toEqual(["unfinishedUploads"]);
    expect(await db.mediaAsset.count()).toBe(1);
    expect(await daily(after)).toMatchObject({ unfinishedUploadsCleared: 1 });
  });

  it("lose the text in the row too, and a file whose report failed goes as well", async () => {
    const inRow = await report();
    await db.reportExport.update({ where: { id: inRow.id }, data: { fileAssetId: null, inlineCsv: "Student,Email\nA,a@example.test" } });
    await daily(after);
    expect((await read(inRow.id)).inlineCsv).toBeNull();
    expect(await db.mediaAsset.count()).toBe(0);
  });
});

describe("notices in the app", () => {
  it("go after their time, read or not, and newer ones stay", async () => {
    const { id: userId } = await createUser();
    const notice = (title: string, daysAgo: number, readAt: Date | null = null) =>
      db.notification.create({ data: { userId, category: "PROJECT", title, readAt, createdAt: later(-daysAgo) } });
    await notice("old and read", RETENTION.notices.days + 1, new Date());
    await notice("old and unread", RETENTION.notices.days + 1);
    await notice("recent", RETENTION.notices.days - 1);
    expect(await daily(new Date())).toMatchObject({ noticesPurged: 2 });
    expect((await db.notification.findMany()).map((n) => n.title)).toEqual(["recent"]);
    expect(await daily(new Date())).toMatchObject({ noticesPurged: 0 });
  });
});
