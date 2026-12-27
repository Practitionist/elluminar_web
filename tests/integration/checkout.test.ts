import { describe, expect, it } from "vitest";

import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { fulfillCapturedPayment } from "@/lib/commerce/fulfillment";
import { resolveCartPricing } from "@/lib/commerce/pricing";
import { db } from "@/lib/db";

import { buy, deliverWebhook, startCheckout } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import {
  createCourse,
  createTenant,
  createUser,
  fulfilmentFootprint,
  setCartToCourses,
  TEST_SETTINGS,
} from "./support/fixtures";
import { actAs } from "./support/session";

describe("checkout confirmation", () => {
  it("fulfils the order that owns the provider order", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id, { priceMinor: 99_900n });
    const learner = await createUser();

    const { orderId, providerPaymentRef } = await buy(learner, [course.id]);

    const order = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(order.status).toBe("PAID");
    // One Payment row per provider order: the CREATED row becomes CAPTURED.
    const payments = await db.payment.findMany({ where: { orderId } });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ status: "CAPTURED", providerPaymentRef });
    expect(
      await db.enrollment.count({
        where: {
          userId: learner.id,
          courseId: course.id,
          grants: { some: { source: "PURCHASE", revokedAt: null } },
        },
      }),
    ).toBe(1);
    // One balanced SALE (clearing, GST, platform fee, seller earnings) and one tax invoice.
    expect(await fulfilmentFootprint(orderId)).toEqual({
      payments: 1,
      invoices: 1,
      enrollments: 1,
      ledgerTransactions: 1,
      ledgerEntries: 4,
    });
    const invoice = await db.invoice.findFirstOrThrow({
      where: { kind: "TAX_INVOICE", payment: { orderId } },
      include: { lines: true },
    });
    expect(invoice.totalMinor).toBe(order.totalMinor);
    expect(invoice.taxableMinor + invoice.cgstMinor + invoice.sgstMinor + invoice.igstMinor).toBe(
      invoice.totalMinor,
    );
    expect(invoice.lines).toHaveLength(1);
  });

  it("a signature for a cheap order cannot unlock an expensive one", async () => {
    const { tenant } = await createTenant();
    const cheap = await createCourse(tenant.id, { priceMinor: 9_900n });
    const expensive = await createCourse(tenant.id, { priceMinor: 5_000_000n });
    const learner = await createUser();

    const cheapOrder = await startCheckout(learner, [cheap.course.id]);
    const expensiveOrder = await startCheckout(learner, [expensive.course.id]);
    const paidCheap = fakeProvider.pay(cheapOrder.providerOrderRef);

    // The exploit this closes: pay the cheap order, then present its genuine
    // signature while naming the expensive order. The action no longer takes
    // an order id at all; one smuggled in is ignored.
    actAs(learner);
    const result = await confirmCheckout({
      ...paidCheap,
      orderId: expensiveOrder.orderId,
    } as Parameters<typeof confirmCheckout>[0]);
    expect(result?.serverError).toBeUndefined();

    expect((await db.order.findUniqueOrThrow({ where: { id: cheapOrder.orderId } })).status).toBe(
      "PAID",
    );
    expect(
      (await db.order.findUniqueOrThrow({ where: { id: expensiveOrder.orderId } })).status,
    ).toBe("PENDING_PAYMENT");
    expect(
      await db.enrollment.count({ where: { userId: learner.id, courseId: expensive.course.id } }),
    ).toBe(0);
  });

  it("refuses a genuine signature presented by a different user", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const buyer = await createUser();
    const other = await createUser();

    const checkout = await startCheckout(buyer, [course.id]);
    const paid = fakeProvider.pay(checkout.providerOrderRef);

    actAs(other);
    const result = await confirmCheckout(paid);
    expect(result?.serverError).toBe("Order not found.");
    expect(await db.enrollment.count({ where: { courseId: course.id } })).toBe(0);
  });

  it("refuses a forged signature", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const checkout = await startCheckout(learner, [course.id]);
    const paid = fakeProvider.pay(checkout.providerOrderRef);

    actAs(learner);
    const result = await confirmCheckout({ ...paid, signature: "0".repeat(64) });
    expect(result?.serverError).toBe("Payment verification failed.");
    expect((await db.order.findUniqueOrThrow({ where: { id: checkout.orderId } })).status).toBe(
      "PENDING_PAYMENT",
    );
  });

  it("refuses when the provider reports a different amount than the order", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id, { priceMinor: 99_900n });
    const learner = await createUser();
    const checkout = await startCheckout(learner, [course.id]);
    const paid = fakeProvider.pay(checkout.providerOrderRef, { amountMinor: 100n });

    actAs(learner);
    const result = await confirmCheckout(paid);
    expect(result?.serverError).toBe("Payment verification failed.");
    expect((await db.order.findUniqueOrThrow({ where: { id: checkout.orderId } })).status).toBe(
      "PENDING_PAYMENT",
    );
    expect(await fulfilmentFootprint(checkout.orderId)).toMatchObject({
      invoices: 0,
      enrollments: 0,
      ledgerTransactions: 0,
      ledgerEntries: 0,
    });
  });

  it("webhook and browser callback together fulfil exactly once", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const checkout = await startCheckout(learner, [course.id]);
    const paid = fakeProvider.pay(checkout.providerOrderRef);

    actAs(learner);
    const [browser, webhook] = await Promise.all([
      confirmCheckout(paid),
      deliverWebhook(fakeProvider.orderPaidEvent(checkout.providerOrderRef), "evt_race"),
    ]);

    // Both callers succeed; the order's row lock picked one to do the work.
    expect(browser?.serverError).toBeUndefined();
    expect(webhook.status).toBe(200);
    expect(await fulfilmentFootprint(checkout.orderId)).toEqual({
      payments: 1,
      invoices: 1,
      enrollments: 1,
      ledgerTransactions: 1,
      ledgerEntries: 4,
    });
  });

  it("a redelivered webhook event changes nothing", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const checkout = await startCheckout(learner, [course.id]);
    fakeProvider.pay(checkout.providerOrderRef);
    const event = fakeProvider.orderPaidEvent(checkout.providerOrderRef);

    expect((await deliverWebhook(event, "evt_1")).status).toBe(200);
    const before = await fulfilmentFootprint(checkout.orderId);
    // Same event id (Razorpay retry) and a fresh id carrying the same payment.
    expect((await deliverWebhook(event, "evt_1")).status).toBe(200);
    expect((await deliverWebhook(event, "evt_2")).status).toBe(200);
    expect(await fulfilmentFootprint(checkout.orderId)).toEqual(before);
    expect(before.enrollments).toBe(1);
  });

  it("a capture on an order we already expired is still fulfilled", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const checkout = await startCheckout(learner, [course.id]);
    await db.order.update({ where: { id: checkout.orderId }, data: { status: "EXPIRED" } });

    fakeProvider.pay(checkout.providerOrderRef);
    const res = await deliverWebhook(
      fakeProvider.orderPaidEvent(checkout.providerOrderRef),
      "evt_late",
    );

    expect(res.status).toBe(200);
    expect((await db.order.findUniqueOrThrow({ where: { id: checkout.orderId } })).status).toBe(
      "PAID",
    );
    expect(await db.enrollment.count({ where: { userId: learner.id, courseId: course.id } })).toBe(
      1,
    );
  });

  it("a second, different capture on a settled order grants nothing and is recorded", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id, { priceMinor: 99_900n });
    const learner = await createUser();
    const bought = await buy(learner, [course.id]);

    const result = await fulfillCapturedPayment({
      provider: "RAZORPAY",
      mode: "TEST",
      providerOrderRef: bought.providerOrderRef,
      providerPaymentRef: "pay_someone_paid_twice",
      paidAmountMinor: 99_900n,
      currency: "INR",
    });

    expect(result.outcome).toBe("orphan");
    expect(await fulfilmentFootprint(bought.orderId)).toMatchObject({
      invoices: 1,
      enrollments: 1,
    });
    expect(
      await db.auditLog.count({
        where: { action: "payment.orphan_capture", entityId: bought.orderId },
      }),
    ).toBe(1);
  });

  it("takes only what was paid for out of the cart the buyer has by then", async () => {
    const { tenant } = await createTenant();
    const [paid, later] = [await createCourse(tenant.id), await createCourse(tenant.id)];
    const activeCart = (userId: string) =>
      db.cart.findFirst({ where: { userId, status: "ACTIVE" }, include: { items: true } });
    const payWithCart = async (courseIds: string[]) => {
      const buyer = await createUser();
      const { orderId, providerOrderRef } = await startCheckout(buyer, [paid.course.id]);
      const cart = await setCartToCourses(buyer.id, courseIds);
      const done = await confirmCheckout(fakeProvider.pay(providerOrderRef));
      expect(done?.data?.status).toBe("confirmed");
      const left = await activeCart(buyer.id);
      return { orderId, cart, left: left?.items.map((i) => i.courseId) };
    };

    // A new cart, started before the payment of the older order arrived.
    expect((await payWithCart([later.course.id])).left).toEqual([later.course.id]);
    expect((await payWithCart([paid.course.id, later.course.id])).left).toEqual([later.course.id]);

    const usual = await payWithCart([paid.course.id]);
    expect(usual.left).toBeUndefined();
    expect(await db.cart.findUniqueOrThrow({ where: { id: usual.cart.id } })).toMatchObject({
      status: "CONVERTED",
      convertedOrderId: usual.orderId,
    });
  });

  it("an amount mismatch on the webhook is a permanent failure answered with 2xx", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id, { priceMinor: 99_900n });
    const learner = await createUser();
    const checkout = await startCheckout(learner, [course.id]);
    fakeProvider.pay(checkout.providerOrderRef, { amountMinor: 100n });

    const res = await deliverWebhook(
      fakeProvider.orderPaidEvent(checkout.providerOrderRef),
      "evt_mismatch",
    );

    // 2xx: Razorpay must not keep retrying (and eventually disable the
    // endpoint over) an event no retry can fix. It is kept as FAILED instead.
    expect(res.status).toBe(200);
    const event = await db.webhookEvent.findFirstOrThrow({ where: { eventRef: "evt_mismatch" } });
    expect(event.status).toBe("FAILED");
    expect(event.error).toMatch(/^PERMANENT: /);
    expect(await db.enrollment.count({ where: { courseId: course.id } })).toBe(0);
  });
});

describe("what can be bought", () => {
  it("a cohort seat can be checked out and fulfilled", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const cohort = await db.cohort.create({
      data: {
        organizationId: tenant.id,
        courseId: course.id,
        name: "January",
        slug: "january",
        startsAt: new Date(Date.now() + 30 * 86400_000),
        status: "OPEN",
        capacity: 10,
        prices: { create: { itemType: "COHORT_SEAT", currency: "INR", amountMinor: 250_000n } },
      },
    });
    const learner = await createUser();
    await db.cart.create({
      data: {
        userId: learner.id,
        status: "ACTIVE",
        items: { create: { itemType: "COHORT_SEAT", cohortId: cohort.id } },
      },
    });

    actAs(learner);
    const created = await createCheckout({});
    // Regression: the order item used to carry both courseId and cohortId,
    // which `order_item_exactly_one_target` rejects.
    expect(created?.serverError).toBeUndefined();
    const payment = await db.payment.findFirstOrThrow({
      where: { orderId: created!.data!.orderId },
    });
    const confirmed = await confirmCheckout(fakeProvider.pay(payment.providerOrderRef!));
    expect(confirmed?.data?.status).toBe("confirmed");
    expect(await db.enrollment.count({ where: { userId: learner.id, cohortId: cohort.id } })).toBe(
      1,
    );
  });

  it("names a draft course and a suspended seller's course, and checks nothing out while they are in the cart", async () => {
    const live = await createTenant();
    const suspended = await createTenant({ status: "SUSPENDED" });
    const draft = await createCourse(live.tenant.id, { status: "DRAFT" });
    const orphaned = await createCourse(suspended.tenant.id);
    const sellable = await createCourse(live.tenant.id);
    const learner = await createUser();

    const cart = await db.cart.create({
      data: {
        userId: learner.id,
        status: "ACTIVE",
        items: {
          create: [
            { itemType: "COURSE", courseId: draft.course.id },
            { itemType: "COURSE", courseId: orphaned.course.id },
            { itemType: "COURSE", courseId: sellable.course.id },
          ],
        },
      },
    });
    actAs(learner);
    const { lines, unavailable } = await resolveCartPricing(cart.id, { userId: learner.id });
    expect(lines.map((l) => l.title)).toEqual([sellable.course.title]);
    expect(unavailable.map((l) => l.title).sort()).toEqual(
      [draft.course.title, orphaned.course.title].sort(),
    );
    const refused = await createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode });
    expect(refused?.serverError).toMatch(/isn't for sale at the moment.*Remove it from your cart/);
    expect(await db.order.count()).toBe(0);

    await db.cartItem.deleteMany({ where: { courseId: { not: sellable.course.id } } });
    const accepted = await createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode });
    expect(accepted?.serverError).toBeUndefined();
  });
});
