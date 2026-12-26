# src/lib/commerce

Money paths. The root `AGENTS.md` applies; the design is in
`docs/start-here/04-commerce-and-ledger.md`. Integration tests in `tests/integration/` prove these
rules; a change here needs one that fails without it.

1. Fulfil only through `fulfillCapturedPayment`. The order comes from the `Payment` row matched by
   provider order reference, never from a caller's id, and the paid amount must equal
   `Payment.amountMinor` and `Order.totalMinor`.
2. Every status change is `updateMany({ where: { id, status: EXPECTED } })` and requires
   `count === 1`: orders, order items, refunds, subscriptions.
3. Webhook, browser and sweeper reach the same functions, so each must be safe to run twice.
4. Provider calls go through `getPaymentProvider()` and never run inside `db.$transaction`.
   Email is sent after the commit.
5. Amounts are `BigInt` paise and rates basis points. Rupee input crosses into paise only in
   `amountInputToMinor`.
6. The ledger is double-entry and append-only. Post through `postLedgerTransaction`
   (`ledger.ts`) with lines from a recipe in `ledger-recipes.ts` and the event's natural key from
   `ledgerKeys`; a correction is a new transaction. Balances are sums of entries. Invoice and
   credit-note numbers come only from `nextInvoiceNumber`.
