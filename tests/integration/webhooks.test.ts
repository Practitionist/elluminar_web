import * as Sentry from "@sentry/nextjs";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The env module snapshots process.env when first imported; set the cron
// secret before anything imports it.
vi.hoisted(() => {
  process.env.CRON_SECRET = "test-cron-secret";
});

import { GET as sweep } from "@/app/api/cron/sweep/route";
import { POST as razorpayWebhook } from "@/app/api/webhooks/razorpay/route";
import { retryFailedRazorpayEvents } from "@/lib/commerce/razorpay-events";
import { reconcileUnpaidOrders } from "@/lib/commerce/reconcile";
import { db } from "@/lib/db";
import { resetThrottleForTests } from "@/lib/observability/throttled-capture";

import { deliverWebhook, startCheckout } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import { createCourse, createTenant, createUser } from "./support/fixtures";

beforeEach(() => {
  resetThrottleForTests();
  vi.mocked(Sentry.captureMessage).mockClear();
  vi.mocked(Sentry.captureException).mockClear();
});

/** An order the buyer has paid at the provider, whose webhook has not been processed. */
async function paidOrder() {
  const { tenant } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const buyer = await createUser();
  const checkout = await startCheckout(buyer, [course.id]);
  fakeProvider.pay(checkout.providerOrderRef);
  return { ...checkout, event: fakeProvider.orderPaidEvent(checkout.providerOrderRef) };
}

const orderStatus = async (orderId: string) =>
  (await db.order.findUniqueOrThrow({ where: { id: orderId } })).status;

describe("Razorpay webhook secret rotation", () => {
  it("accepts an event signed with the secret being rotated out", async () => {
    const { orderId, event } = await paidOrder();
    const res = await deliverWebhook(event, "evt_previous_secret", "previous");
    expect(res.status).toBe(200);
    expect(await orderStatus(orderId)).toBe("PAID");
  });

  it("refuses a signature from any other secret, records nothing, and reports once", async () => {
    const { orderId, event } = await paidOrder();
    for (let i = 0; i < 5; i++) {
      const res = await deliverWebhook(event, `evt_forged_${i}`, "unknown");
      expect(res.status).toBe(401);
    }
    expect(await db.webhookEvent.count()).toBe(0);
    expect(await orderStatus(orderId)).toBe("PENDING_PAYMENT");
    expect(vi.mocked(Sentry.captureMessage)).toHaveBeenCalledTimes(1);
  });
});

describe("Razorpay webhook payload validation", () => {
  it("records a signed payload of the wrong shape as SKIPPED with a reason, answers 2xx, changes nothing", async () => {
    const { orderId, providerOrderRef } = await paidOrder();
    const res = await deliverWebhook(
      {
        event: "order.paid",
        payload: {
          order: { entity: { id: providerOrderRef, amount_paid: "99900", currency: "INR" } },
        },
      },
      "evt_bad_shape",
    );

    expect(res.status).toBe(200);
    const row = await db.webhookEvent.findFirstOrThrow({ where: { eventRef: "evt_bad_shape" } });
    expect(row.status).toBe("SKIPPED");
    expect(row.error).toContain("amount_paid");
    expect(await orderStatus(orderId)).toBe("PENDING_PAYMENT");

    // A redelivery is deduplicated, not reprocessed.
    expect((await deliverWebhook({ event: "order.paid" }, "evt_bad_shape")).status).toBe(200);
    expect(await db.webhookEvent.count({ where: { eventRef: "evt_bad_shape" } })).toBe(1);
  });

  it("records a signed body that is not JSON as SKIPPED rather than asking for a retry", async () => {
    const res = await deliverWebhook("not json at all", "evt_not_json");
    expect(res.status).toBe(200);
    const row = await db.webhookEvent.findFirstOrThrow({ where: { eventRef: "evt_not_json" } });
    expect(row.status).toBe("SKIPPED");
    expect(row.error).toBe("body is not JSON");
  });

  it("keeps the reason when a well-formed event is skipped", async () => {
    await deliverWebhook({ event: "payment.failed", payload: {} }, "evt_failed_payment");
    const row = await db.webhookEvent.findFirstOrThrow({
      where: { eventRef: "evt_failed_payment" },
    });
    expect(row.status).toBe("SKIPPED");
    expect(row.error).toBe("payment.failed changes nothing");
  });

  it("notes why a payment failed without closing it, so the buyer can still pay", async () => {
    const { orderId, providerOrderRef, event } = await paidOrder();
    const failed = (description: string) => ({
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_declined",
            order_id: providerOrderRef,
            error_code: "BAD_REQUEST_ERROR",
            error_description: description,
          },
        },
      },
    });
    const payment = () => db.payment.findFirstOrThrow({ where: { orderId } });

    await deliverWebhook(failed("Declined by the bank"), "evt_declined");
    expect(await payment()).toMatchObject({
      status: "CREATED",
      failureCode: "BAD_REQUEST_ERROR",
      failureMessage: "Declined by the bank",
    });
    expect(await orderStatus(orderId)).toBe("PENDING_PAYMENT");

    await deliverWebhook(event, "evt_paid_after_decline");
    expect(await orderStatus(orderId)).toBe("PAID");

    // One that arrives late changes nothing.
    await deliverWebhook(failed("Too late"), "evt_declined_late");
    expect(await payment()).toMatchObject({
      status: "CAPTURED",
      failureMessage: "Declined by the bank",
    });
  });
});

describe("webhook body size", () => {
  it("refuses an oversized body with 413 before verifying or storing it", async () => {
    const res = await razorpayWebhook(
      new NextRequest("http://localhost/api/webhooks/razorpay", {
        method: "POST",
        body: "x".repeat(300 * 1024),
        headers: { "x-razorpay-signature": "irrelevant" },
      }),
    );
    expect(res.status).toBe(413);
    expect(await db.webhookEvent.count()).toBe(0);
  });
});

describe("webhook retry sweeper", () => {
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

  async function failedEvent(event: object, attempts: number, receivedAt: Date) {
    return db.webhookEvent.create({
      data: {
        provider: "RAZORPAY",
        mode: "TEST",
        eventRef: `evt_sweep_${attempts}_${receivedAt.getTime()}`,
        eventType: "order.paid",
        signatureValid: true,
        rawBody: JSON.stringify(event),
        status: "FAILED",
        error: "connection reset",
        attempts,
        receivedAt,
      },
    });
  }

  it("reprocesses a due event and counts the attempt", async () => {
    const { orderId, event } = await paidOrder();
    const row = await failedEvent(event, 1, minutesAgo(15));

    expect(await retryFailedRazorpayEvents()).toEqual({ recovered: 1, stillFailing: 0 });
    const after = await db.webhookEvent.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe("PROCESSED");
    expect(after.attempts).toBe(2);
    expect(await orderStatus(orderId)).toBe("PAID");
  });

  it("leaves an event alone until its backoff has passed", async () => {
    const { event } = await paidOrder();
    // Three attempts behind it: due at 60 minutes, not 30.
    const row = await failedEvent(event, 3, minutesAgo(30));

    expect(await retryFailedRazorpayEvents()).toEqual({ recovered: 0, stillFailing: 0 });
    expect((await db.webhookEvent.findUniqueOrThrow({ where: { id: row.id } })).attempts).toBe(3);
  });

  it("alerts once when an event uses its last attempt, and never retries it again", async () => {
    const { event } = await paidOrder();
    const row = await failedEvent(event, 11, minutesAgo(3 * 24 * 60));
    // A retryable failure: the settings row that names the supplier on the invoice is missing.
    await db.platformSettings.delete({ where: { id: 1 } });
    expect(await retryFailedRazorpayEvents()).toEqual({ recovered: 0, stillFailing: 1 });

    const after = await db.webhookEvent.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe("FAILED");
    expect(after.attempts).toBe(12);
    const exhausted = vi
      .mocked(Sentry.captureMessage)
      .mock.calls.filter(([message]) => String(message).includes("will not be retried"));
    expect(exhausted).toHaveLength(1);

    expect(await retryFailedRazorpayEvents()).toEqual({ recovered: 0, stillFailing: 0 });
    expect((await db.webhookEvent.findUniqueOrThrow({ where: { id: row.id } })).attempts).toBe(12);
  });

  it("skips, with a reason, a stored payload that does not validate", async () => {
    const row = await failedEvent({ event: 42 }, 1, minutesAgo(15));
    await retryFailedRazorpayEvents();
    const after = await db.webhookEvent.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe("SKIPPED");
    expect(after.error).toContain("unrecognised payload");
  });
});

describe("cron bearer", () => {
  const call = (authorization?: string) =>
    sweep(
      new NextRequest("http://localhost/api/cron/sweep", {
        headers: authorization ? { authorization } : {},
      }),
    );

  it("runs with the exact bearer secret and refuses anything else", async () => {
    expect((await call("Bearer test-cron-secret")).status).toBe(200);
    for (const header of [
      undefined,
      "Bearer test-cron-secre",
      "bearer test-cron-secret",
      "Bearer tést-cron-secret",
    ]) {
      expect((await call(header)).status).toBe(401);
    }
  });
});

describe("reconciliation of paid orders whose webhook never arrived", () => {
  const HOUR = 60 * 60_000;

  /** `hours` after its expiry, last asked about `asked` hours after its expiry. */
  async function age(orderId: string, hours: number, asked: number) {
    const expiresAt = new Date(Date.now() - hours * HOUR);
    await db.order.update({ where: { id: orderId }, data: { expiresAt, status: "EXPIRED" } });
    await db.payment.updateMany({
      where: { orderId },
      data: { updatedAt: new Date(expiresAt.getTime() + asked * HOUR) },
    });
  }

  it("recovers an order most of a day after it expired, once", async () => {
    const { orderId } = await paidOrder();
    await age(orderId, 20, 0);
    expect(await reconcileUnpaidOrders()).toEqual({ checked: 1, recovered: 1 });
    expect(await orderStatus(orderId)).toBe("PAID");
    expect(await reconcileUnpaidOrders()).toEqual({ checked: 0, recovered: 0 });
  });

  it("does not ask again about an unpaid order it has just asked about, or one older than a day", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const recent = await startCheckout(await createUser(), [course.id]);
    await age(recent.orderId, 0.1, -0.5);
    expect(await reconcileUnpaidOrders()).toEqual({ checked: 1, recovered: 0 });
    expect(await reconcileUnpaidOrders()).toEqual({ checked: 0, recovered: 0 });

    const { orderId } = await paidOrder();
    await age(orderId, 25, 0);
    expect(await reconcileUnpaidOrders()).toEqual({ checked: 0, recovered: 0 });
  });
});
