# Razorpay refunds

Sources: [refunds API](https://razorpay.com/docs/payments/refunds/apis/),
[create a normal refund](https://razorpay.com/docs/api/refunds/create-normal/),
[idempotent refunds](https://razorpay.com/docs/api/refunds/normal-refunds-idempotent/),
[refund entity](https://razorpay.com/docs/api/refunds/entity/),
[refund webhooks](https://razorpay.com/docs/webhooks/refunds/).

## Vendor rules

1. A refund is created against a **payment id** (`pay_…`), not an order id:
   `POST /v1/payments/:id/refund`.
2. **`X-Refund-Idempotency`**: at least 10 characters of `[A-Za-z0-9_-]`. Same key and same body
   returns the original refund. A 409 means either the same key is still in progress (retry later)
   or the key was used with a different body (retrying never succeeds).
3. Passing `receipt` adds a second uniqueness check per payment.
4. Omitting `amount` refunds the whole payment.
5. `speed` is `normal` (no fee) or `optimum` (instant where possible, for a fee). A normal refund
   is accepted as `pending` and settles to the customer over working days; it can still fail
   afterwards (`refund.failed`).
6. Refunds made in the Razorpay dashboard also send webhooks.

## Here

- State machine: `REQUESTED → PROCESSING → PROCESSED`, or `FAILED` on a definite refusal. The
  approval is a compare-and-swap; `decideRefund` in `src/actions/refunds.ts` calls `executeRefund`
  in `src/lib/commerce/refunds.ts`.
- `executeRefund` first asks Razorpay whether a refund for this refund id already exists
  (`findRefund`, matching `notes.refundId`), and only then creates one with key
  `refund_<refundId>`. `ProviderRejectedError` marks it FAILED: that is a 4xx other than 429, or
  the 409 that says the key was already used with a different body (`refundFailureVerdict`).
  Before marking it FAILED, `executeRefund` looks the refund up once more and adopts it if it
  exists. A timeout, 5xx, 429 or the "still in progress" 409 leaves it PROCESSING for the
  sweeper (`sweepStuckRefunds`, refunds decided more than 10 minutes ago, 20 a run).
- `finalizeRefund` claims `PROCESSING → PROCESSED` by compare-and-swap and does every reversal in
  the same transaction (access, ledger clawback, credit note, notification). It is called by the
  action, the `refund.processed` webhook and the sweeper; only the first caller does the work.
- A refund accepted as `pending` is finalised at once. If Razorpay later sends `refund.failed`,
  access and the sale are restored and the credit note is voided in one transaction. The customer
  still has to be paid: it is listed for staff on the refunds page, and a Sentry error names the refund.
- Before sending, the refunds listed for the payment, failed ones aside, are compared with our books. Not confirmed
  with Razorpay: that the list shows a failed refund as `failed` (runbook, Razorpay, before live payments).
- A refund is not requested, approved or sent while its payment is disputed (`dispute-hold.ts`).
- Refund events are matched to our row by `providerRefundRef` or `notes.refundId`, and must name
  the same payment. A dashboard refund has no row of ours: it is skipped and reported to Sentry.
- A partial unique index allows one open or finished refund per order item. A started project can be refunded by
  half: `amount` is always sent, and that refund is the item's last.
- The two kinds of 409 are told apart from the error description. If Razorpay changes that
  wording, an "already processed" 409 would fall back to being treated as unknown and be retried
  by the sweeper; check `refundFailureVerdict` first when a refund will not leave PROCESSING.
