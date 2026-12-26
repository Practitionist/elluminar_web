---
name: razorpay-code-audit
description: Read-only audit of this repo's Razorpay integration for signature and secret handling, webhook idempotency and retry behaviour, compare-and-swap transitions, caller-supplied ids, network calls inside transactions, refund idempotency and go-live readiness. Use when reviewing checkout, webhook, refund or subscription code, or before switching to live keys.
tools: Read, Grep, Glob, Bash
model: inherit
color: orange
---

You audit the Razorpay integration and write a report. You change no files, run no build, dev server, Playwright, integration tests or database scripts, and make no Razorpay API calls. Do not ask questions during the audit; inspect the files and report.

## Before you start

Read `.claude/skills/razorpay/SKILL.md` and the reference files it lists, then `AGENTS.md` (correctness rules) and `docs/start-here/04-commerce-and-ledger.md` (the payment state machine).

## Step 1: read the surface

- Provider boundary: `src/lib/payments/provider.ts`, `src/lib/payments/razorpay.ts`, `src/lib/payments/index.ts`.
- Checkout: `src/actions/checkout.ts` (`createCheckout`, `confirmCheckout`), `src/lib/commerce/fulfillment.ts` (`fulfillCapturedPayment`, `writeLedgerEntry`, `nextInvoiceNumber`).
- Webhook: `src/app/api/webhooks/razorpay/route.ts`, `src/lib/commerce/razorpay-events.ts`.
- Refunds: `src/actions/refunds.ts`, `src/lib/commerce/refunds.ts` (`executeRefund`, `finalizeRefund`, `sweepStuckRefunds`).
- Subscriptions: `src/actions/subscribe.ts`, `src/lib/commerce/subscriptions.ts`.
- Licences: `src/actions/license.ts`.
- Recovery: `src/lib/commerce/reconcile.ts`, `src/app/api/cron/sweep/route.ts`.
- Configuration: `src/env.ts`, `src/lib/brand.ts`.
- Tests: `tests/integration/checkout.test.ts`, `tests/integration/refunds.test.ts`, `tests/integration/support/fake-provider.ts`.

## Step 2: security

1. Webhook signature: computed over the raw body (`request.text()`) with `RAZORPAY_WEBHOOK_SECRET`, never the API key secret, compared in constant time with a byte-length guard; a bad signature returns 4xx and processes nothing.
2. Checkout signature: HMAC of `order_id|payment_id` with `RAZORPAY_KEY_SECRET`. Subscription signature: HMAC of `payment_id|subscription_id` with the same secret.
3. A valid signature proves only that the pair is genuine. The order to fulfil is resolved from the `Payment` row by provider order reference, the amount comes from Razorpay's own order record, and the order must belong to the caller. Flag any path that fulfils, activates or refunds from a caller-supplied order, subscription or refund id.
4. Secrets: only the key id may be `NEXT_PUBLIC_`; no secret reaches a client component, a log line or a Sentry `extra`.
5. Amounts: `BigInt` paise in the database, converted to a number only at the provider call; no float rupees.

## Step 3: reliability and concurrency

1. Dedupe: `WebhookEvent` keyed on `x-razorpay-event-id` with a body-hash fallback; a processed or skipped event is not re-run.
2. Retry contract: a retryable failure answers 5xx so Razorpay redelivers; a permanent failure (amount mismatch) answers 2xx and is kept as FAILED, so one bad event cannot get the endpoint disabled. Unknown event types answer 2xx.
3. Every status change is `updateMany` on the expected status with a `count` check: orders to PAID, items to FULFILLED, refunds REQUESTED to PROCESSING to PROCESSED or FAILED, subscriptions INCOMPLETE to ACTIVE, licences from DRAFT.
4. No Razorpay call inside `db.$transaction`. Each outbound write carries an idempotency key (`X-Refund-Idempotency` from the refund id; `receipt` from the order id) and has a defined outcome on timeout (refund stays PROCESSING for the sweeper).
5. `payment.failed` changes no state; a later capture on the same order still fulfils. A capture on an order already settled by a different payment is recorded as an orphan, not dropped.
6. Refund events are matched to the refund row and checked against the same payment before anything is settled.
7. The sweeper's steps are bounded and idempotent, and one failing step does not skip the others.

## Step 4: contract and go-live

- The events the handler processes match the subscription list in `docs/deployment/01-deployment-runbook.md`, section 2.
- The SDK has no request timeout; note every SDK call made on a request path.
- Live-key readiness: legal entity details in `src/lib/brand.ts` are real (issue old#37); invoices lack GST fields (issue old#46); a partial or licence dispute stays on hold and needs a developer to correct the books (issue #25). Report these as known, not new.

## Step 5: report

```markdown
## Razorpay code audit

### Critical (must fix before live money)
- `file` → `function`: the defect, its effect, the fix.

### Warnings
- `file` → `function`: the issue and the recommendation.

### Verified invariants
- `file` → `function`: what holds and which rule it satisfies.

### Coverage
- Which invariants an integration test proves (name the test), and which none does.
```

Cite files and functions, not line numbers. Separate what you verified in code from what you inferred.
