# Razorpay webhooks

Sources: [setup](https://razorpay.com/docs/webhooks/setup-edit-payments/),
[validate and test](https://razorpay.com/docs/webhooks/validate-test/),
[best practices](https://razorpay.com/docs/webhooks/best-practices/),
[FAQs](https://razorpay.com/docs/webhooks/faqs/).

## Vendor rules

1. **2xx within 5 seconds**, or the delivery counts as failed.
2. **Retries with exponential backoff for 24 hours**; if every attempt fails, Razorpay **disables
   the endpoint** and emails the alert address.
3. **No self-serve replay.** Missed deliveries are replayed only through a support ticket, for
   events up to 15 days old on an enabled endpoint.
4. **At least once, in no guaranteed order.** A refund event can arrive before the approval call
   returns; `order.paid` and `payment.captured` both arrive for one capture.
5. **Signature**: HMAC-SHA256 of the **raw body** with the **webhook secret** (not the API key
   secret), hex, in `x-razorpay-signature`. Parse after verifying, never before.
6. **`x-razorpay-event-id`** is stable across retries of one event, but it is not covered by the
   signature.
7. Payloads: `order.paid` carries both `payload.order.entity` and `payload.payment.entity`; refund
   events carry `payload.refund.entity` with `payment_id`.

## Here

- `src/app/api/webhooks/razorpay/route.ts` reads `request.text()`, verifies with
  `verifyWebhookSignature` (constant-time, byte-length guarded), answers 401 on a bad signature
  and stores nothing.
- Dedupe: `WebhookEvent` unique on `(provider, eventRef)`, where `eventRef` is
  `x-razorpay-event-id` or a SHA-256 of the body. A forged header can only re-key a verified
  body, and every handler is idempotent.
- **Processing is inline**, not deferred: a retryable failure answers 500 so Razorpay redelivers;
  a permanent failure (`PermanentEventError`, an amount mismatch) answers 2xx and stays FAILED with
  a `PERMANENT: ` prefix, so one bad event cannot get the endpoint disabled. Unknown event types
  answer 2xx as skipped. Slow processing past 5 seconds is safe only because handlers are
  idempotent.
- `processRazorpayEvent` in `src/lib/commerce/razorpay-events.ts` handles `order.paid` and
  `payment.captured` (fulfil by provider order id), `payment.failed` (notes the reason on the payment, moves no status),
  `refund.processed` and `refund.failed`, `payment.dispute.*` (`src/lib/commerce/disputes.ts`), and
  `subscription.*`.
- After Razorpay stops retrying: `retryFailedRazorpayEvents` (run by the sweeper) re-runs FAILED
  non-permanent and stuck PROCESSING events older than 10 minutes, up to 12 attempts, 20 a run;
  `reconcileUnpaidOrders` asks Razorpay about orders for 24 hours after their expiry.
- The events the dashboard must send are listed in
  [the deployment runbook](../../../../docs/deployment/01-deployment-runbook.md), section 2.

## Dispute events

Sources: [events](https://razorpay.com/docs/webhooks/disputes.md),
[entity](https://razorpay.com/docs/api/disputes/entity/), read on 2026-12-26.

- Six events: `created`, `under_review`, `action_required`, `won`, `lost`, `closed`. Each carries the
  payment and the dispute. `action_required` has the status `open`.
- `amount_deducted` is 0 unless the dispute is lost. No fee is in the payload.
- `respond_by` and `created_at` are Unix seconds.
- Phases: `fraud`, `retrieval`, `chargeback`, `pre_arbitration`, `arbitration`. The docs do not say whether
  a later phase keeps the dispute's id, so a newer event on a decided dispute goes to staff.

## Rotating the webhook secret

Razorpay retries an event with the secret that signed it first, so a plain swap makes those
retries fail with 401; an event that fails the signature check is never stored, and the sweeper
cannot recover what was never stored. So rotate in two steps: put the old value in
`RAZORPAY_WEBHOOK_SECRET_PREVIOUS` and the new one in `RAZORPAY_WEBHOOK_SECRET`
(`verifyWebhookSignature` in `src/lib/payments/razorpay.ts` accepts either), change the secret in
the Razorpay dashboard, and remove the `_PREVIOUS` variable once Razorpay's 24-hour retry window
for events signed with the old secret has passed.

## Testing

Integration tests build a signed request and call the route handler directly
(`tests/integration/checkout.test.ts`, `tests/integration/refunds.test.ts`). Never send a signed
webhook to a deploy preview or production.
