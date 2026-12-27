import * as Sentry from "@sentry/nextjs";
import { describe, expect, it, vi } from "vitest";

import { confirmCheckout, createCheckout } from "@/actions/checkout";
import {
  activateLicense,
  confirmLicenseValue,
  recordLicensePayment,
  setLicenseCreditAllowance,
} from "@/actions/license";
import { preparePayout, recordPayoutPaid } from "@/actions/payouts";
import { decideRefund } from "@/actions/refunds";
import { retryFailedRazorpayEvents } from "@/lib/commerce/razorpay-events";
import { executeRefund, finalizeRefund, sweepStuckRefunds } from "@/lib/commerce/refunds";
import { resolveCartPricing } from "@/lib/commerce/pricing";
import { lockCohortSeats } from "@/lib/commerce/reservations";
import { db } from "@/lib/db";

import { buy, deliverWebhook, startCheckout } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import {
  createCourse,
  createLedgerAccount,
  createTenant,
  createUser,
  proformaFor,
  setCartToCourses,
  TEST_SETTINGS,
  type TestUser,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** Finite things, test and live money, tax documents and contract money. */

const DAY = 86_400_000;

describe("cohort seats", () => {
  async function cohortOf(capacity: number) {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    return db.cohort.create({
      data: {
        organizationId: tenant.id,
        courseId: course.id,
        name: "January",
        slug: "january",
        startsAt: new Date(Date.now() + 30 * DAY),
        status: "OPEN",
        capacity,
        prices: { create: { productType: "COURSE", currency: "INR", amountMinor: 250_000n } },
      },
    });
  }
  const seat = (cohort: { id: string; courseId: string }) => ({
    productType: "COURSE" as const,
    productId: cohort.courseId,
    cohortId: cohort.id,
  });
  const fillCart = (user: TestUser, cohort: { id: string; courseId: string }) =>
    db.cart.create({ data: { userId: user.id, items: { create: seat(cohort) } } });
  async function checkout(user: TestUser) {
    actAs(user);
    return createCheckout({ billingStateCode: "29" });
  }
  async function pay(user: TestUser, orderId: string) {
    const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
    actAs(user);
    return confirmCheckout(fakeProvider.pay(payment.providerOrderRef!));
  }

  it("an unpaid order holds the last seat until it expires", async () => {
    const cohort = await cohortOf(1);
    const [first, second] = [await createUser(), await createUser()];
    await fillCart(first, cohort);
    await fillCart(second, cohort);
    const held = await checkout(first);
    expect(held?.serverError).toBeUndefined();
    expect((await checkout(second))?.serverError).toContain("is full");
    // The holder is not in their own way.
    expect((await checkout(first))?.serverError).toBeUndefined();

    await db.order.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await checkout(second))?.serverError).toBeUndefined();
  });

  it("one person has one unpaid order per cohort, and paying again returns to it", async () => {
    const cohort = await cohortOf(5);
    const learner = await createUser();
    await fillCart(learner, cohort);
    const first = await checkout(learner);
    expect((await checkout(learner))?.data?.orderId).toBe(first!.data!.orderId);

    const { course } = await createCourse((await createTenant()).tenant.id);
    const cart = await db.cart.findFirstOrThrow({ where: { userId: learner.id } });
    await db.cartItem.create({
      data: { cartId: cart.id, productType: "COURSE", productId: course.id },
    });
    expect((await checkout(learner))?.serverError).toContain("another unpaid checkout");
    expect(await db.order.count()).toBe(1);

    await db.order.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await checkout(learner))?.serverError).toBeUndefined();
  });

  it("a seat paid for after its hold expired is honoured, even past capacity", async () => {
    const cohort = await cohortOf(1);
    const [late, second] = [await createUser(), await createUser()];
    await fillCart(late, cohort);
    await fillCart(second, cohort);
    const { orderId } = (await checkout(late))!.data!;
    await db.order.update({
      where: { id: orderId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await pay(second, (await checkout(second))!.data!.orderId);
    expect((await pay(late, orderId))?.data?.status).toBe("confirmed");
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      expect.stringContaining("oversold"),
      expect.objectContaining({ extra: expect.objectContaining({ orderId }) }),
    );
  });

  it("two orders holding the same two cohorts in opposite order are both fulfilled", async () => {
    const cohorts = [await cohortOf(5), await cohortOf(5)];
    const orders = [];
    for (const held of [cohorts, [...cohorts].reverse()]) {
      const user = await createUser();
      await db.cart.create({
        data: {
          userId: user.id,
          items: {
            create: held.map((cohort, i) => ({
              ...seat(cohort),
              addedAt: new Date(Date.now() + i * 1000),
            })),
          },
        },
      });
      const { orderId } = (await checkout(user))!.data!;
      const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
      fakeProvider.pay(payment.providerOrderRef!);
      orders.push(payment.providerOrderRef!);
    }
    const responses = await Promise.all(
      orders.map((ref, i) => deliverWebhook(fakeProvider.orderPaidEvent(ref), `evt_two_${i}`)),
    );
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(await db.order.count({ where: { status: "PAID" } })).toBe(2);
    expect(await db.enrollment.count()).toBe(4);
  });

  it("two checkouts at once count each other: the second waits, then sees the first's hold", async () => {
    const cohort = await cohortOf(1);
    const users = [await createUser(), await createUser()];
    // What `createCheckout` does, without its session, so both can run at the same moment.
    const hold = (user: TestUser) =>
      db.$transaction(async (tx) => {
        const seats = (await lockCohortSeats(tx, cohort.id, user.id))!;
        if (seats.taken >= seats.capacity!) return "full";
        await new Promise((resolve) => setTimeout(resolve, 100));
        await tx.order.create({
          data: {
            userId: user.id,
            status: "PENDING_PAYMENT",
            billingName: user.name,
            billingEmail: user.email,
            expiresAt: new Date(Date.now() + 60_000),
            items: {
              create: {
                ...seat(cohort),
                sellerOrganizationId: cohort.organizationId,
                title: "Seat",
                refundRuleVersion: 1,
                unitAmountMinor: 0n,
                totalMinor: 0n,
              },
            },
          },
        });
        return "held";
      });
    expect((await Promise.all(users.map(hold))).sort()).toEqual(["full", "held"]);
  });

  it("a refunded seat is on sale again, and its former holder can buy again", async () => {
    const cohort = await cohortOf(1);
    const learner = await createUser();
    await fillCart(learner, cohort);
    const { orderId } = (await checkout(learner))!.data!;
    expect((await pay(learner, orderId))?.data?.status).toBe("confirmed");
    const item = await db.orderItem.findFirstOrThrow({ where: { orderId } });
    const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
    const refund = await db.refund.create({
      data: {
        paymentId: payment.id,
        orderItemId: item.id,
        amountMinor: item.totalMinor,
        reason: "GOODWILL",
        status: "PROCESSING",
      },
    });
    await finalizeRefund(refund.id, { providerRefundRef: "rfnd_seat" });

    await fillCart(learner, cohort);
    const again = await checkout(learner);
    expect(again?.serverError).toBeUndefined();
    expect((await pay(learner, again!.data!.orderId))?.data?.status).toBe("confirmed");
    expect(
      await db.enrollmentGrant.count({
        where: { enrollment: { cohortId: cohort.id }, revokedAt: null },
      }),
    ).toBe(1);
  });
});

describe("coupon caps", () => {
  async function shop(coupon: { maxRedemptions?: number; maxPerUser?: number }) {
    const { tenant } = await createTenant();
    const a = await createCourse(tenant.id);
    const b = await createCourse(tenant.id);
    await db.coupon.create({
      data: { code: "HALF", name: "Half", discountType: "PERCENT", percentBps: 5000, ...coupon },
    });
    return { a: a.course, b: b.course };
  }
  async function checkoutWith(user: TestUser, courseId: string) {
    await setCartToCourses(user.id, [courseId]);
    actAs(user);
    return createCheckout({ couponCode: "half", billingStateCode: "29" });
  }

  it("an unpaid order uses the coupon, so opening many does not multiply it", async () => {
    const { a, b } = await shop({ maxPerUser: 1 });
    const learner = await createUser();
    expect((await checkoutWith(learner, a.id))?.serverError).toBeUndefined();
    expect((await checkoutWith(learner, b.id))?.serverError).toContain("another unpaid checkout");
    expect(await db.couponRedemption.count()).toBe(1);

    await db.order.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await checkoutWith(learner, b.id))?.serverError).toBeUndefined();
  });

  it("paying again for the same cart returns to the same order", async () => {
    const { a } = await shop({ maxPerUser: 1 });
    const learner = await createUser();
    const first = await checkoutWith(learner, a.id);
    const second = await checkoutWith(learner, a.id);
    expect(second?.data?.orderId).toBe(first!.data!.orderId);
    expect(second?.data?.checkout).toEqual(first!.data!.checkout);
    expect(await db.order.count()).toBe(1);
  });

  it("one unpaid order at a time, also when the coupon may be used more often", async () => {
    const { a, b } = await shop({ maxPerUser: 5 });
    const learner = await createUser();
    expect((await checkoutWith(learner, a.id))?.serverError).toBeUndefined();
    expect((await checkoutWith(learner, b.id))?.serverError).toContain("another unpaid checkout");
  });

  it("an expired order cannot use the coupon again when it is paid late: staff refund it", async () => {
    const { a, b } = await shop({ maxPerUser: 1 });
    const learner = await createUser();
    const admin = await createUser({ role: "admin" });
    const ref = async (orderId: string) =>
      (await db.payment.findFirstOrThrow({ where: { orderId } })).providerOrderRef!;
    const late = (await checkoutWith(learner, a.id))!.data!.orderId;
    await db.order.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const used = (await checkoutWith(learner, b.id))!.data!.orderId;
    expect((await confirmCheckout(fakeProvider.pay(await ref(used))))?.data?.status).toBe(
      "confirmed",
    );

    // The browser and the webhook both report it, and the webhook is sent twice.
    vi.mocked(Sentry.captureMessage).mockClear();
    const paid = fakeProvider.pay(await ref(late));
    const event = fakeProvider.orderPaidEvent(paid.providerOrderRef);
    const [browser] = await Promise.all([confirmCheckout(paid), deliverWebhook(event, "evt_l1")]);
    expect((await deliverWebhook(event, "evt_l2")).status).toBe(200);
    expect(browser?.serverError).toContain("returning the money");
    expect(await db.enrollment.count({ where: { userId: learner.id } })).toBe(1);
    expect((await db.order.findUniqueOrThrow({ where: { id: late } })).status).toBe("EXPIRED");
    expect(await db.ledgerTransaction.count({ where: { kind: "SALE" } })).toBe(1);
    expect(Sentry.captureMessage).toHaveBeenCalledTimes(1);

    const [refund, ...others] = await db.refund.findMany();
    expect(others).toEqual([]);
    expect(refund).toMatchObject({ status: "REQUESTED", kind: "ORDER", orderItemId: null });
    actAs(admin);
    const rejected = await decideRefund({ refundId: refund!.id, decision: "REJECTED", reason: "The rules give nothing back here." });
    expect(rejected?.serverError).toContain("can only be refunded");
    const approved = await decideRefund({ refundId: refund!.id, decision: "APPROVED" });
    expect(approved?.data?.status).toBe("processed");
    expect(fakeProvider.refundCalls).toBe(1);
    // There was no sale, so nothing is reversed.
    expect(await db.ledgerTransaction.count({ where: { kind: "REFUND" } })).toBe(0);
  });

  it("other people's unpaid orders count towards the total, and nobody is charged full price", async () => {
    const { a } = await shop({ maxRedemptions: 1 });
    const [first, second] = [await createUser(), await createUser()];
    await checkoutWith(first, a.id);
    const cart = await setCartToCourses(second.id, [a.id]);
    const quote = await resolveCartPricing(cart.id, { userId: second.id, couponCode: "HALF" });
    expect(quote.coupon).toBeNull();
    expect((await checkoutWith(second, a.id))?.serverError).toContain("reached its limit");
    expect(await db.order.count()).toBe(1);
  });
});

describe("test and live money", () => {
  async function paidInTest() {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const checkout = await startCheckout(learner, [course.id]);
    return { learner, course, ...checkout };
  }

  it("a live capture cannot pay for an order placed in test mode", async () => {
    const { orderId, providerOrderRef } = await paidInTest();
    fakeProvider.pay(providerOrderRef);
    fakeProvider.accountMode = "LIVE";
    const res = await deliverWebhook(fakeProvider.orderPaidEvent(providerOrderRef), "evt_live");
    expect(res.status).toBe(200); // recorded, never retried
    expect(await db.webhookEvent.findFirstOrThrow()).toMatchObject({
      mode: "LIVE",
      status: "FAILED",
      error: expect.stringMatching(/^PERMANENT: /),
    });
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe(
      "PENDING_PAYMENT",
    );
    expect(await db.enrollmentGrant.count()).toBe(0);
  });

  it("each deployment sweeps only the events and refunds of its own account", async () => {
    const ctx = await paidInTest();
    fakeProvider.pay(ctx.providerOrderRef);
    await db.webhookEvent.create({
      data: {
        provider: "RAZORPAY",
        mode: "TEST",
        eventRef: "evt_waiting",
        eventType: "order.paid",
        signatureValid: true,
        rawBody: JSON.stringify(fakeProvider.orderPaidEvent(ctx.providerOrderRef)),
        status: "FAILED",
        attempts: 1,
        receivedAt: new Date(Date.now() - 3_600_000),
      },
    });
    fakeProvider.accountMode = "LIVE";
    expect(await retryFailedRazorpayEvents()).toEqual({ recovered: 0, stillFailing: 0 });
    fakeProvider.accountMode = "TEST";
    expect(await retryFailedRazorpayEvents()).toEqual({ recovered: 1, stillFailing: 0 });

    const payment = await db.payment.findFirstOrThrow({ where: { orderId: ctx.orderId } });
    const item = await db.orderItem.findFirstOrThrow({ where: { orderId: ctx.orderId } });
    const refund = await db.refund.create({
      data: {
        paymentId: payment.id,
        orderItemId: item.id,
        amountMinor: item.totalMinor,
        reason: "GOODWILL",
        status: "PROCESSING",
        decidedAt: new Date(Date.now() - 3_600_000),
      },
    });
    fakeProvider.accountMode = "LIVE";
    expect(await sweepStuckRefunds()).toEqual({ processed: 0, failed: 0, pending: 0 });
    // Asked directly, it waits for the right deployment rather than being marked failed.
    expect(await executeRefund(refund.id)).toEqual({ status: "pending" });
    expect(fakeProvider.refundCalls).toBe(0);
  });

  it("a refund cannot be approved with the other account's keys", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const { orderId } = await buy(learner, [course.id]);
    const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
    const refund = await db.refund.create({
      data: { paymentId: payment.id, amountMinor: 1n, reason: "GOODWILL" },
    });
    fakeProvider.accountMode = "LIVE";
    actAs(await createUser({ role: "admin" }));
    const result = await decideRefund({ refundId: refund.id, decision: "APPROVED" });
    expect(result?.serverError).toContain("other Razorpay account");
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe(
      "REQUESTED",
    );
  });
});

describe("tax invoices", () => {
  it("is not issued while the supplier's details are unknown; the sale still completes", async () => {
    await db.platformSettings.update({ where: { id: 1 }, data: { sellerCin: null } });
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const { orderId } = await buy(learner, [course.id]);
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("PAID");
    expect(await db.invoice.count()).toBe(0);
  });

  it("is not issued while the buyer's state is unknown", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    await setCartToCourses(learner.id, [course.id]);
    actAs(learner);
    const { orderId } = (await createCheckout({}))!.data!;
    const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
    await confirmCheckout(fakeProvider.pay(payment.providerOrderRef!));
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("PAID");
    expect(await db.invoice.count()).toBe(0);
  });

  it("charges IGST to a buyer in another state", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    await setCartToCourses(learner.id, [course.id]);
    actAs(learner);
    const { orderId } = (await createCheckout({ billingGstin: "27AAAAA0000A1Z5" }))!.data!;
    const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
    await confirmCheckout(fakeProvider.pay(payment.providerOrderRef!));
    const invoice = await db.invoice.findFirstOrThrow();
    expect(invoice).toMatchObject({
      orderId,
      paymentId: payment.id,
      kind: "TAX_INVOICE",
      sacCode: TEST_SETTINGS.sellerSacCode,
      buyerGstin: "27AAAAA0000A1Z5",
      placeOfSupplyStateCode: "27",
      cgstMinor: 0n,
    });
    expect(invoice.igstMinor).toBeGreaterThan(0n);
  });
});

describe("contract money", () => {
  async function draft(kind: "CATALOG" | "CREDIT_POOL" = "CATALOG") {
    const { tenant } = await createTenant({ type: "COMPANY" });
    await db.organization.update({ where: { id: tenant.id }, data: { stateCode: "27" } });
    const license = await db.license.create({
      data: {
        organizationId: tenant.id,
        kind,
        scopeAll: kind === "CATALOG",
        seats: kind === "CATALOG" ? 5 : 0,
        startsAt: new Date(Date.now() - DAY),
        endsAt: new Date(Date.now() + 30 * DAY),
        contractValueMinor: 100n, // what the buyer typed: a rupee
      },
    });
    actAs(await createUser({ role: "admin" }));
    const status = async () =>
      (await db.license.findUniqueOrThrow({ where: { id: license.id } })).status;
    return { license, status };
  }

  it("a licence activates only when the confirmed value has been received in full", async () => {
    const { license, status } = await draft();
    const pay = (amountRupees: number, reference: string) =>
      recordLicensePayment({ licenseId: license.id, amountRupees, reference });

    expect((await pay(1, "UTR-A"))?.data?.activated).toBe(false); // nobody confirmed a value
    const confirmed = await confirmLicenseValue({ licenseId: license.id, valueRupees: 1000 });
    expect(confirmed?.data?.activated).toBe(false);
    expect((await pay(998.99, "UTR-B"))?.data?.activated).toBe(false);
    expect(await status()).toBe("DRAFT");
    expect((await pay(0.01, "UTR-C"))?.data?.activated).toBe(true);
    expect(await status()).toBe("ACTIVE");

    // Each instalment has its own invoice, to the organization's state.
    const invoices = await db.invoice.findMany({ where: { licenseId: license.id } });
    expect(invoices).toHaveLength(3);
    expect(invoices.every((i) => i.paymentId && i.placeOfSupplyStateCode === "27")).toBe(true);
  });

  it("confirming a value that is already covered activates it", async () => {
    const { license, status } = await draft();
    await recordLicensePayment({ licenseId: license.id, amountRupees: 500, reference: "UTR-A" });
    const result = await confirmLicenseValue({ licenseId: license.id, valueRupees: 500 });
    expect(result?.data?.activated).toBe(true);
    expect(await status()).toBe("ACTIVE");
  });

  it("an allowance needs a reason, applies to credit pools only, and is audited", async () => {
    const pool = await draft("CREDIT_POOL");
    const set = (licenseId: string, reason: string) =>
      setLicenseCreditAllowance({ licenseId, allowanceRupees: 50, reason });
    expect((await set(pool.license.id, "short"))?.validationErrors).toBeTruthy();
    expect(
      (await set(pool.license.id, "Purchase order is on its way."))?.serverError,
    ).toBeUndefined();
    const catalog = await draft();
    expect((await set(catalog.license.id, "Purchase order is on its way."))?.serverError).toContain(
      "Credit pool not found",
    );
    // The log is permanent and the reason is free text, so the words are on the licence only.
    const [entry, ...others] = await db.auditLog.findMany({
      where: { action: "license.credit_allowance.set" },
      include: { changes: true },
    });
    expect(others).toEqual([]);
    expect(JSON.stringify(entry!.changes)).not.toContain("Purchase order");
    expect(
      (await db.license.findUniqueOrThrow({ where: { id: pool.license.id } })).notes,
    ).toContain("Purchase order is on its way.");
  });

  it("the reason for activating early stays on the licence, not in the audit log", async () => {
    const { license } = await draft();
    await proformaFor(license.id);
    const activated = await activateLicense({
      licenseId: license.id,
      reason: "Agreed with the buyer by phone.",
    });
    expect(activated?.serverError).toBeUndefined();
    const entry = await db.auditLog.findFirstOrThrow({
      where: { action: "license.activated_without_payment" },
      include: { changes: true },
    });
    expect(JSON.stringify(entry.changes)).not.toContain("by phone");
    expect(
      (await db.license.findUniqueOrThrow({ where: { id: license.id } }))
        .activationOverrideReason,
    ).toContain("by phone");
  });
});

describe("payouts", () => {
  it("the same bank reference is recorded once per account, however it is typed", async () => {
    const { tenant } = await createTenant();
    const account = await createLedgerAccount("EARNINGS_PAYABLE", { organizationId: tenant.id });
    const revenue = await createLedgerAccount("PLATFORM_REVENUE");
    const earn = (idempotencyKey: string) =>
      db.ledgerTransaction.create({
        data: {
          kind: "ADJUSTMENT",
          idempotencyKey,
          entries: {
            create: [
              { accountId: revenue.id, direction: "DEBIT", amountMinor: 100_000n },
              { accountId: account.id, direction: "CREDIT", amountMinor: 100_000n },
            ],
          },
        },
      });
    actAs(await createUser({ role: "admin" }));
    const pay = async (reference: string) => {
      const prepared = await preparePayout({ ledgerAccountId: account.id });
      expect(prepared?.serverError).toBeUndefined();
      return recordPayoutPaid({ payoutId: prepared!.data!.payoutId, reference });
    };
    await earn("test:earnings");
    expect((await pay("utr-001"))?.serverError).toBeUndefined();
    await earn("test:later-earnings");
    expect((await pay(" UTR-001 "))?.serverError).toContain("already recorded");
    expect((await pay(""))?.validationErrors).toBeTruthy();
    expect(await db.payout.count({ where: { status: "PAID" } })).toBe(1);
    expect(await db.ledgerTransaction.count({ where: { kind: "PAYOUT" } })).toBe(1);
  });
});
