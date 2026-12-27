# ADR 0006: Payments are bound to orders by the provider reference; transitions are compare-and-swap

- **Status**: Accepted on 2026-11-11 by the owner. Landed in pull request old#93.
- **Date**: 2026-11-11
- **Amended by**: [0016](0016-double-entry-ledger.md) (fulfilment, refunds and payouts post balanced double-entry ledger transactions)
- **Author**: Platform engineering
- **Related**: [Commerce and ledger](../start-here/04-commerce-and-ledger.md), issue old#90

## Context

The browser confirmation verified a signature that did not cover the order id and then
fulfilled whatever order id the caller sent, without checking the amount. The webhook found
orders through `notes`. Fulfilment set orders paid from any status and wrote a second payment
row. Refund approval had no compare-and-swap, no idempotency key and no failure path. Issue
old#90 lists the related state-machine gaps.

## Decision

- One `Payment` row per provider order, unique on `(provider, providerOrderRef)`.
- Both the browser path and the webhook resolve the order from that row, never from caller
  input or `notes`, and confirm the paid amount.
- The order becomes PAID by a conditional update from PENDING_PAYMENT, FAILED or EXPIRED. That
  row lock decides races. A capture that cannot be applied is recorded as an orphan and
  refunded, never dropped.
- The webhook handles `order.paid` and `payment.captured`; `payment.failed` no longer changes
  order status; it only notes the reason on the payment.
- Refunds: compare-and-swap to PROCESSING, idempotent provider call, one idempotent finaliser
  shared by the action, the webhook and the sweeper.
- Subscriptions are confirmed by provider subscription reference and never revived by a late
  charge event.

The full sequence is in `docs/start-here/04-commerce-and-ledger.md`.

## Rejected

- **A strict transition from PENDING_PAYMENT only** (as issue old#90 first proposed). Razorpay
  can capture on an order we marked failed or expired; refusing would take money and grant
  nothing.
- **Acknowledging webhooks before processing.** Gives up Razorpay's retries.
- **A lock-ordering helper or retry wrapper for fulfil-versus-refund deadlocks.** The losing
  fulfilment takes no locks and refunds exist only after payment, so the deadlock cannot
  occur.

## Consequences

- The browser component and the action change in the same deploy (the action no longer
  accepts an order id).
- The Razorpay dashboard must subscribe to `order.paid`.
- Needs schema additions under the `schema-approved` label: the unique index above, a partial
  unique index on open refunds per order item, and invoice series rows created by migration.

## Revisit when

A second payment provider is added (Dodo, issue old#1) or payouts are automated (issue old#14).
