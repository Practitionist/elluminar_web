import "server-only";

import * as Sentry from "@sentry/nextjs";

import { fulfillCapturedPayment, PaymentMismatchError } from "@/lib/commerce/fulfillment";
import { db } from "@/lib/db";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { getPaymentProvider } from "@/lib/payments";
import { timeIsUp, type Until } from "@/lib/timed-steps";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * Paid-but-unfulfilled orders. The webhook and the browser callback are both
 * best-effort from our side: a deploy can swap out the browser's action
 * mid-payment, and a webhook can outlive Razorpay's retries. So once an order
 * expires, the provider is asked directly whether it was paid.
 *
 * An order stays in view for 24 hours after its expiry and is asked about less often
 * as it ages. `Payment.updatedAt` of a CREATED payment is when it was last asked about
 * (nothing else writes the row before capture), so a check is due by elapsed time and a
 * late or missed run only delays it. That bounds the cost of an abandoned checkout to
 * about ten provider calls in total.
 *
 * Just-expired orders have their own allowance per run, because their buyers may be
 * waiting, and older ones have theirs, so neither crowds out the other. Within each,
 * the order asked about longest ago goes first: in a backlog every order gets a turn,
 * and a pile of abandoned checkouts cannot hide a paid one.
 */
const GROUPS = [
  { take: 25, bands: [{ from: 0, to: HOUR, recheckAfter: 10 * MINUTE }] },
  {
    take: 15,
    bands: [
      { from: HOUR, to: 6 * HOUR, recheckAfter: 2 * HOUR },
      { from: 6 * HOUR, to: 24 * HOUR, recheckAfter: 6 * HOUR },
    ],
  },
];

/** `until`: a slow provider does not use up the time of the run; the rest stay due. */
export async function reconcileUnpaidOrders(now = new Date(), until: Until = Infinity) {
  const provider = getPaymentProvider();
  const mode = provider.mode();
  if (!provider.isConfigured() || !mode) return { checked: 0, recovered: 0 };

  const ago = (ms: number) => new Date(now.getTime() - ms);
  const groups = await Promise.all(
    GROUPS.map(({ take, bands }) =>
      db.payment.findMany({
        where: {
          provider: provider.kind,
          // A database shared by test and live deployments holds both; each asks about its own.
          mode,
          status: "CREATED",
          providerOrderRef: { not: null },
          OR: bands.map((band) => ({
            updatedAt: { lte: ago(band.recheckAfter) },
            order: {
              status: { in: ["PENDING_PAYMENT", "FAILED", "EXPIRED"] },
              expiresAt: { gt: ago(band.to), lte: ago(band.from) },
            },
          })),
        },
        orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
        take,
        select: { id: true, updatedAt: true, providerOrderRef: true, orderId: true },
      }),
    ),
  );
  const payments = groups.flat();
  let checked = 0;

  // One report per run, not one per order: a provider outage fails every order
  // in the batch the same way.
  const failures = createRunReporter("reconcile");
  const recoveredOrders: Array<string | null> = [];
  for (const payment of payments) {
    if (timeIsUp(until)) break;
    const providerOrderRef = payment.providerOrderRef!;
    try {
      // Recorded before asking, so an order that always errors still goes to the back of
      // the queue, and an overlapping run does not ask twice.
      const claimed = await db.payment.updateMany({
        where: { id: payment.id, status: "CREATED", updatedAt: payment.updatedAt },
        data: { updatedAt: now },
      });
      if (claimed.count !== 1) continue;
      checked += 1;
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
  return { checked, recovered: recoveredOrders.length };
}
