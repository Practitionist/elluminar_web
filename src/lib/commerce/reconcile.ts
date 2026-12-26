import "server-only";

import * as Sentry from "@sentry/nextjs";

import { fulfillCapturedPayment, PaymentMismatchError } from "@/lib/commerce/fulfillment";
import { db } from "@/lib/db";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { getPaymentProvider } from "@/lib/payments";

/**
 * Paid-but-unfulfilled orders. The webhook and the browser callback are both
 * best-effort from our side: a deploy can swap out the browser's action
 * mid-payment, and a webhook can outlive Razorpay's retries. So around the time
 * an order would expire, the provider is asked directly whether it was paid.
 *
 * The window is deliberately narrow (an order is looked at for ~15 minutes
 * around its expiry) so an abandoned checkout costs a handful of provider
 * calls, not one per sweep forever.
 */
export async function reconcileUnpaidOrders(now = new Date()) {
  const provider = getPaymentProvider();
  const mode = provider.mode();
  if (!provider.isConfigured() || !mode) return { checked: 0, recovered: 0 };

  const payments = await db.payment.findMany({
    where: {
      provider: provider.kind,
      mode,
      status: "CREATED",
      providerOrderRef: { not: null },
      order: {
        status: { in: ["PENDING_PAYMENT", "FAILED", "EXPIRED"] },
        expiresAt: { gt: new Date(now.getTime() - 15 * 60_000), lte: now },
      },
    },
    orderBy: { createdAt: "asc" },
    take: 25,
    select: { providerOrderRef: true, orderId: true },
  });

  // One report per run, not one per order: a provider outage fails every order
  // in the batch the same way.
  const failures = createRunReporter("reconcile");
  const recoveredOrders: Array<string | null> = [];
  for (const payment of payments) {
    const providerOrderRef = payment.providerOrderRef!;
    try {
      const order = await provider.fetchOrder(providerOrderRef);
      if (order.status !== "paid") continue;
      const captured = await provider.findCapturedPayment(providerOrderRef);
      if (!captured) continue;
      const result = await fulfillCapturedPayment({
        provider: provider.kind,
        mode,
        providerOrderRef,
        providerPaymentRef: captured.providerPaymentRef,
        paidAmountMinor: order.amountPaidMinor,
        currency: order.currency,
        method: captured.method,
      });
      if (result.outcome === "fulfilled") recoveredOrders.push(payment.orderId);
    } catch (err) {
      // One bad order must not stop the sweep.
      const mismatch = err instanceof PaymentMismatchError;
      failures.add(
        mismatch ? "amount-mismatch" : "order-check-failed",
        err,
        { orderId: payment.orderId, providerOrderRef },
        mismatch ? "error" : "warning",
      );
    }
  }
  failures.flush();
  if (recoveredOrders.length > 0) {
    Sentry.captureMessage("orders fulfilled by reconciliation — their webhooks never landed", {
      level: "warning",
      tags: { area: "reconcile" },
      extra: { recovered: recoveredOrders.length, orderIds: recoveredOrders.slice(0, 10) },
    });
  }
  return { checked: payments.length, recovered: recoveredOrders.length };
}
