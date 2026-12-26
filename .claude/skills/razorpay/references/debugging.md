# Razorpay debugging runbooks

Read evidence with `SELECT` through the Supabase MCP (writes are gated and need the owner) and
with Razorpay's dashboard or the opt-in Razorpay MCP in test mode. Never fix data by hand without
the owner. Prisma model names are the table names here (`"WebhookEvent"`, `"Payment"`,
`"Refund"`, `"Order"`), quoted.

## 1. Webhook deliveries fail with 401

1. The secret in `RAZORPAY_WEBHOOK_SECRET` must be the webhook's own secret from the dashboard, not
   `RAZORPAY_KEY_SECRET`.
2. Was the secret rotated? Retries of older events are signed with the old secret and fail; see
   [webhooks](webhooks.md), "Rotating the webhook secret".
3. Events that fail verification are not stored, so the sweeper cannot recover them. Look in the
   dashboard's webhook log and Sentry (`razorpay webhook signature verification failed`).
4. If Razorpay disabled the endpoint after 24 hours of failures, re-enable it in the dashboard.
   Missed captures are found by `reconcileUnpaidOrders` only for orders that expired in the last
   24 hours; older ones need a manual check.

## 2. Paid, but no enrolment

1. `confirmCheckout` returns `pending` when Razorpay does not yet report the order as paid; the
   webhook then fulfils.
2. Find the event: `SELECT "eventType", status, attempts, error, "receivedAt" FROM "WebhookEvent"
   WHERE payload::text LIKE '%<order_id>%' ORDER BY "receivedAt";`
3. `FAILED` with an error that does not start with `PERMANENT: `: the sweeper retries it (up to 12
   attempts). `PERMANENT: captured amount does not match`: Razorpay's amount contradicts ours;
   nothing was written and it needs a person.
4. `SKIPPED` for a capture: no `Payment` row has that provider order id (a subscription charge, or
   an order created elsewhere).
5. A capture on an order already settled by another payment is recorded as an orphan and alerted;
   it needs a refund.

## 3. Refund stuck in PROCESSING

1. Expected after a timeout, 5xx, 429 or a "still in progress" 409 from Razorpay. `sweepStuckRefunds` retries refunds
   decided more than 10 minutes ago; `executeRefund` first looks for an existing refund with the
   same `notes.refundId`, so a retry never refunds twice.
2. If it stays PROCESSING across many sweeps, check Razorpay for refunds on the payment and
   compare `notes.refundId`. A 409 for a reused key with a different body should have marked it
   FAILED; if it did not, Razorpay's wording may have changed (see `refundFailureVerdict`).

## 4. Refund marked PROCESSED, then `refund.failed`

Access and the sale are restored and the credit note is voided, all in one transaction. The customer has
not been paid: a Sentry error names the refund, and the learner can ask again.

## 5. Subscription not active

1. `confirmSubscription` (`src/actions/subscribe.ts`) looks the row up by provider subscription id,
   checks the user, and moves `INCOMPLETE → ACTIVE` with Razorpay's period.
2. Entitlement needs `currentPeriodEnd` in the future; charge events never revive a cancelled or
   expired subscription.
3. Subscribing fails with an unknown plan id: see trap 1 in [go-live](go-live.md).
