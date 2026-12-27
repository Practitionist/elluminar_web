# Razorpay API and SDK quirks

Vendor behaviour first, then what this repo does about it. SDK facts are for `razorpay` (the Node
SDK, `^2.9.6` in `package.json`).

## SDK

1. **Custom headers are dropped.** The SDK sends only its own allowlisted headers, so
   `X-Refund-Idempotency` cannot be passed through it, and `payments.refund` takes no headers.
   Here: refunds go through `postRefund` in `src/lib/payments/razorpay.ts` with `fetch` and Basic
   auth.
2. **No request timeout.** The SDK exposes no timeout option, so a hung connection waits as long
   as the platform lets the function run. Here: `postRefund` passes `AbortSignal.timeout(20_000)`,
   and every SDK call is wrapped in `withProviderTimeout`, which throws `ProviderTimeoutError`.
   A timeout means the outcome is unknown; no caller treats it as a refusal.

## Errors

3. **`BAD_REQUEST_ERROR` covers most 4xx**: bad credentials (401), an id Razorpay has never seen
   (often 400, not 404, including a test-mode id queried with live keys), a duplicate `receipt`,
   invalid `notes` or amount. Do not read every 4xx as "the request was malformed".
4. **The error envelope can be missing.** Read `body?.error?.description` defensively. Here:
   `postRefund` does.
5. **A 409 on an idempotent request is not a refusal**: either the same key is still in flight, or
   the key was used with a different body. Here: `refundFailureVerdict` reads the description; "still
   in progress" and 429 are an unknown outcome (the refund stays PROCESSING), "already processed"
   with a different body is a refusal.

## Orders and payments

6. **Empty `notes` come back as `[]`**, not `{}`. Here: `findRefund` and the refund-event handler
   in `src/lib/commerce/razorpay-events.ts` check `Array.isArray(notes)`.
7. **Limits**: `notes` at most 15 keys and 256 characters per key and value; `receipt` at most 40
   characters and unique per order ([orders](https://razorpay.com/docs/api/orders/create/)). Here:
   `receipt` is our order id (a cuid).
8. **Amounts are integer paise**; the minimum order is ₹1 (100 paise). Here: `Number(amountMinor)`
   at the call only. Zero-price orders cannot be checked out (issue old#58).
9. **Uncaptured-payment expiry**: Razorpay's pages disagree (3 days on the payment life-cycle page,
   5 days on the capture-settings API page). This repo sets no capture options, so the account's
   dashboard setting applies.
10. **One order, many attempts.** In a UPI app a buyer can retry inside the app: `payment.failed`
    arrives, then `payment.captured` for the same order. Here: `payment.failed` moves no status,
    and a capture on a FAILED or EXPIRED order still fulfils.
11. **Test mode rejects repeated-digit phone numbers** (`9999999999`) with an opaque "Invalid mobile
    number". Here: `createCheckout` passes the buyer's phone through unfiltered; use a number such
    as `9876543210` in tests.
12. **`retry.max_count` is ignored on web Checkout**; only `retry.enabled` works there
    ([Standard Checkout options](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/)).

## Refunds

13. **Omitting `amount` refunds the whole payment.** Never write `amount: x || undefined`. Here:
    `postRefund` always sends the refund's own amount.
14. **`speed`** in the request is `normal` or `optimum`; `instant` is rejected. The response's
    `speed_processed` can be `normal` or `instant`. Here: `speed: "normal"`.

## Subscriptions

15. **Plan ids belong to one mode.** A plan created with test keys does not exist for live keys.
    Here: `subscribeToPlan` stores the plan id in `SubscriptionPlan.providerRefs` under
    `razorpay:<INTERVAL>:INR`, with no mode in the key, and reuses it forever (a later price
    change does not create a new plan). See [go-live](go-live.md).
16. **Subscription signature** is HMAC-SHA256 of `razorpay_payment_id|razorpay_subscription_id`
    with the API key secret (`verifyRazorpaySubscriptionSignature`).
