---
name: razorpay
description: Vendor reference for Razorpay as this repo uses it — Orders and Standard Checkout, the checkout and subscription signatures, webhooks (signature over the raw body, x-razorpay-event-id, 5-second and 24-hour rules, auto-disable), refunds over plain HTTPS with X-Refund-Idempotency, Razorpay Subscriptions, API and SDK quirks, test mode versus live mode, the go-live checklist, and debugging runbooks. Use when working on src/lib/payments, the Razorpay webhook, checkout, refunds or subscriptions, when a payment, refund or webhook misbehaves, or before switching to live keys.
---

# Razorpay

Vendor facts and the traps they set, mapped onto this repo's files. The money rules themselves
(ownership, compare-and-swap, no caller-supplied order ids, network calls outside transactions,
`BigInt` paise) are in `AGENTS.md`; the payment state machine is in
[Commerce and ledger](../../../docs/start-here/04-commerce-and-ledger.md). This skill does not
restate them.

Vendor facts here were verified against Razorpay's documentation by the sibling Familiarise
repository and are cited to Razorpay's pages; re-check a page before relying on a number.

## What this repo uses

| Razorpay product | Here | File |
|---|---|---|
| Orders + Standard Checkout | One order per checkout; `receipt` is our order id | `src/lib/payments/razorpay.ts` (`createCheckout`, `fetchOrder`, `findCapturedPayment`) |
| Checkout signature | HMAC-SHA256 of `order_id|payment_id` with the API key secret | `verifyCheckoutSignature`; used by `confirmCheckout` in `src/actions/checkout.ts` |
| Webhooks | Signature over the raw body with the webhook secret; processed inline | `src/app/api/webhooks/razorpay/route.ts`, `src/lib/commerce/razorpay-events.ts` |
| Refunds | Plain HTTPS with `X-Refund-Idempotency`, not the SDK | `postRefund` in `src/lib/payments/razorpay.ts`; `src/lib/commerce/refunds.ts` |
| Subscriptions | Plans created on first subscribe; subscription signature `payment_id|subscription_id` | `src/lib/payments/razorpay.ts`, `src/actions/subscribe.ts`, `src/lib/commerce/subscriptions.ts` |
| Recovery | Sweeper and provider polling | `src/lib/commerce/reconcile.ts`, `retryFailedRazorpayEvents`, `sweepStuckRefunds`, `src/app/api/cron/sweep/route.ts` |

Not used: RazorpayX (payouts are recorded by hand, issue old#14), Customers and saved cards,
Razorpay Invoices (invoices are issued in-house by `nextInvoiceNumber` in
`src/lib/commerce/fulfillment.ts`), Route, the Disputes API. Dispute webhooks are not handled.

Vendor types stay inside `src/lib/payments/`; the rest of the code sees `PaymentProvider`
(`src/lib/payments/provider.ts`).

## References

| File | Read it when |
|---|---|
| [api-quirks](references/api-quirks.md) | Calling any Razorpay API or reading its responses |
| [webhooks](references/webhooks.md) | Changing the webhook route or event handling, or rotating the secret |
| [refunds](references/refunds.md) | Changing refund execution or refund events |
| [go-live](references/go-live.md) | Moving from test keys to live keys, or testing in test mode |
| [debugging](references/debugging.md) | A payment, refund, subscription or webhook is stuck or wrong |

## Opt-in Razorpay MCP

`.mcp.razorpay.example.json` defines a remote Razorpay MCP server. It can create orders and
refunds and has no read-only mode, so it is not in `.mcp.json.example`. To use it: copy the
example to the git-ignored `.mcp.razorpay.json`, put one `Authorization: Basic <base64 of key_id:key_secret>`
line for a **test-mode** key in the git-ignored `.mcp.razorpay.headers` (`chmod 600`), and start
the session from the repository root with `claude --mcp-config .mcp.razorpay.json`. Never use
live credentials with it, and never print the headers file.

## Verification

Unit tests (`pnpm test`) cannot reach Razorpay. Money behaviour is proven by the integration
tests in `tests/integration/`, which replace Razorpay with an in-memory provider that signs with
test secrets (`tests/integration/support/fake-provider.ts`); CI runs them. Never verify against
the shared database or with live money.
