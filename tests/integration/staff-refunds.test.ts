import { beforeEach, describe, expect, it, vi } from "vitest";

import { decideRefund, requestRefund, startRefund } from "@/actions/refunds";
import AdminAccountsPage from "@/app/(admin)/admin/accounts/page";
import AdminOrdersPage from "@/app/(admin)/admin/orders/page";
import AdminRefundsPage from "@/app/(admin)/admin/refunds/page";
import OrdersPage from "@/app/(learn)/learn/orders/page";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { hasOpenRefund } from "@/lib/learning/project-runs";
import { sweepReminders } from "@/lib/reminders";

import { renderPage, textOf } from "../support/render";
import { buy } from "./support/checkout";
import { inDays } from "./support/clock";
import { fakeProvider } from "./support/fake-provider";
import { boughtProject, createCourse, createTenant, createUser, passTwoFactor, payableBalance, type TestUser } from "./support/fixtures";
import { runAs } from "./support/session";

/** Staff start a refund for somebody: also beyond the buyer's own rules, and never around the approval. */

const REASON = "Our video player was down for you for a week.";
const mail = vi.mocked(sendEmail);
beforeEach(() => {
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
});

/** Somebody who bought a course whose refund window has closed. */
async function boughtCourse() {
  const { tenant } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const [buyer, staff] = [await createUser(), await createUser({ role: "ADMIN" })];
  const { orderId } = await buy(buyer, [course.id]);
  const { id } = await db.orderItem.findFirstOrThrow({ where: { orderId } });
  const item = await db.orderItem.update({ where: { id }, data: { refundableUntil: inDays(-1) } });
  return { tenant, course, buyer, staff, item };
}

const start = (who: TestUser, orderItemId: string, reason = REASON) =>
  runAs(who, () => startRefund({ orderItemId, reason }));
const ask = (buyer: TestUser, orderItemId: string) => runAs(buyer, () => requestRefund({ orderItemId }));
const approve = (who: TestUser, refundId: string) =>
  runAs(who, () => decideRefund({ refundId, decision: "APPROVED" }));
const refundOf = (orderItemId: string) => db.refund.findFirstOrThrow({ where: { orderItemId }, orderBy: { id: "desc" } });
const noticesTo = (user: TestUser) => db.notification.findMany({ where: { userId: user.id, category: "REFUND" } });
const mailTo = (user: TestUser) => mail.mock.calls.map(([m]) => m).filter((m) => m.to === user.email);

describe("a refund that staff start", () => {
  it("gives everything back beyond the buyer's rules, once approved, and tells the buyer once", async () => {
    const { tenant, buyer, staff, item } = await boughtCourse();
    expect((await ask(buyer, item.id))?.serverError).toContain("window");
    mail.mockClear();

    expect((await start(staff, item.id))?.serverError).toBeUndefined();
    const refund = await refundOf(item.id);
    expect(refund).toMatchObject({
      status: "REQUESTED",
      kind: "ITEM",
      amountMinor: item.totalMinor,
      reason: "GOODWILL",
      note: REASON,
      requestedById: staff.id,
    });
    expect(await db.auditLog.count({ where: { action: "refund.started_by_staff", entityId: refund.id, actorId: staff.id } })).toBe(1);
    expect(fakeProvider.refundCalls).toBe(0);
    expect(await noticesTo(buyer)).toEqual([]);

    expect((await approve(staff, refund.id))?.data?.status).toBe("processed");
    await sweepReminders();
    await sweepReminders();
    const [notice, ...more] = await noticesTo(buyer);
    expect(more).toEqual([]);
    const [email, ...others] = mailTo(buyer);
    expect(others).toEqual([]);
    for (const text of [notice!.body, email!.text]) expect(text).toContain(REASON);
    expect(await runAs(buyer, async () => textOf(await renderPage(OrdersPage())))).toContain(REASON);

    expect(await db.enrollmentGrant.count({ where: { orderItemId: item.id, revokedAt: null } })).toBe(0);
    expect(await db.invoice.count({ where: { refundId: refund.id, kind: "CREDIT_NOTE" } })).toBe(1);
    const account = await db.ledgerAccount.findFirstOrThrow({
      where: { organizationId: tenant.id, kind: "EARNINGS_PAYABLE" },
    });
    expect(await payableBalance(account.id)).toBe(0n);
    expect((await start(staff, item.id))?.serverError).toContain("Already refunded");
  });

  it("reaches a blocked buyer by email", async () => {
    const { buyer, staff, item } = await boughtCourse();
    await db.user.update({ where: { id: buyer.id }, data: { banned: true } });
    mail.mockClear();
    await start(staff, item.id);
    await approve(staff, (await refundOf(item.id)).id);
    await sweepReminders();
    expect(mailTo(buyer).map((m) => m.text)).toEqual([expect.stringContaining(REASON)]);
  });

  it("takes everything back of a project that has started, stops it at once and ends it", async () => {
    const { learner, admin, item, projectRun, assignment } = await boughtProject({ run: { status: "IN_PROGRESS" } });
    expect((await start(admin, item.id))?.serverError).toBeUndefined();
    const refund = await refundOf(item.id);
    // The buyer alone would get half.
    expect(refund.amountMinor).toBe(item.totalMinor);
    expect(await hasOpenRefund(db, item.id)).toBe(true);
    expect((await ask(learner, item.id))?.serverError).toContain("already open");
    expect((await approve(admin, refund.id))?.data?.status).toBe("processed");
    expect((await db.projectRun.findUniqueOrThrow({ where: { id: projectRun.id } })).status).toBe("REFUNDED");
    expect((await db.mentorAssignment.findUniqueOrThrow({ where: { id: assignment.id } })).unassignedAt).not.toBeNull();
  });

  it("leaves a project that was passed its result", async () => {
    const { admin, item, projectRun } = await boughtProject({ run: { status: "PASSED" } });
    expect((await start(admin, item.id))?.serverError).toBeUndefined();
    expect((await approve(admin, (await refundOf(item.id)).id))?.data?.status).toBe("processed");
    expect((await db.projectRun.findUniqueOrThrow({ where: { id: projectRun.id } })).status).toBe("PASSED");
  });

  it("is made once when two of the team, or the buyer, ask at the same moment", async () => {
    const { learner, admin, item } = await boughtProject({ run: { status: "IN_PROGRESS" } });
    const other = await createUser({ role: "ADMIN" });
    const results = await Promise.all([start(admin, item.id), start(other, item.id), ask(learner, item.id)]);
    expect(results.filter((r) => r?.data)).toHaveLength(1);
    expect(await db.refund.count({ where: { orderItemId: item.id } })).toBe(1);
  });

  it("is refused for an own order, while the bank decides, without a reason, and to everybody else", async () => {
    const { buyer, staff, item } = await boughtCourse();
    expect((await start(buyer, item.id))?.serverError).toBeDefined();
    expect((await start(staff, item.id, "short"))?.validationErrors).toBeDefined();

    const { course } = await createCourse((await createTenant()).tenant.id);
    const { orderId } = await buy(staff, [course.id]);
    const own = await db.orderItem.findFirstOrThrow({ where: { orderId } });
    expect((await start(staff, own.id))?.serverError).toContain("your own order");
    // Nor approved by the one who gets the money.
    const colleague = await createUser({ role: "ADMIN" });
    expect((await start(colleague, own.id))?.serverError).toBeUndefined();
    expect((await approve(staff, (await refundOf(own.id)).id))?.serverError).toContain("somebody else");

    const payment = await db.payment.findFirstOrThrow({ where: { orderId: item.orderId } });
    await db.paymentDispute.create({
      data: {
        mode: "TEST",
        providerDisputeRef: "disp_1",
        providerPaymentRef: payment.providerPaymentRef!,
        paymentId: payment.id,
        status: "OPEN",
        amountMinor: payment.amountMinor,
        lastEventAt: new Date(),
      },
    });
    expect((await start(staff, item.id))?.serverError).toContain("dispute");
    expect(await db.refund.count({ where: { orderItemId: item.id } })).toBe(0);
  });

  it("can be stopped: the buyer keeps everything and reads why, without an email", async () => {
    const { buyer, staff, item } = await boughtCourse();
    mail.mockClear();
    await start(staff, item.id);
    const { id: refundId } = await refundOf(item.id);
    const why = "We wrote to the wrong person.";
    expect((await runAs(staff, () => decideRefund({ refundId, decision: "REJECTED", reason: why })))?.serverError).toBeUndefined();
    await sweepReminders();
    expect(mailTo(buyer)).toEqual([]);
    expect((await noticesTo(buyer)).map((n) => n.body)).toEqual([expect.stringContaining(why)]);
    const page = await runAs(buyer, async () => textOf(await renderPage(OrdersPage())));
    expect(page).toContain(why);
    expect(page).not.toContain("refund refused");
    expect((await start(staff, item.id))?.serverError).toBeUndefined();
  });

  it("is offered on the order and on the person's page until one is open, and never for the viewer's own", async () => {
    const { buyer, staff, item } = await boughtCourse();
    const { orderNo } = await db.order.findUniqueOrThrow({ where: { id: item.orderId } });
    const q = Promise.resolve({ q: String(orderNo) });
    const pages = (who: TestUser) =>
      runAs(who, async () => [
        textOf(await renderPage(AdminOrdersPage({ searchParams: q }))),
        textOf(await renderPage(AdminAccountsPage({ searchParams: q }))),
      ]);
    for (const page of await pages(staff)) expect(page).toContain("Start a refund");
    await start(staff, item.id);
    for (const page of await pages(staff)) expect(page).not.toContain("Start a refund");
    expect(await runAs(staff, async () => textOf(await renderPage(AdminRefundsPage())))).toContain("started by our team");

    await db.refund.deleteMany();
    await db.user.update({ where: { id: buyer.id }, data: { role: "ADMIN" } });
    await passTwoFactor(buyer.id);
    for (const page of await pages({ ...buyer, role: "ADMIN" })) expect(page).not.toContain("Start a refund");
  });
});
