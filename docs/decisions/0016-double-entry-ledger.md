# ADR 0016: A double-entry ledger enforced by the database

- **Status**: Accepted on 2026-11-11 by the owner. Landed with the schema rewrite. Amends [0006](0006-payment-state-machine.md). The mentor-fee posting is amended by [0019](0019-mentor-fee-per-review.md), the payout guard by [0034](0034-payout-lines.md).
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [Commerce and ledger](../start-here/04-commerce-and-ledger.md), [Data model](../start-here/02-data-model.md), [0014](0014-single-file-schema-rewrite.md)

## Context

The old ledger wrote one signed row per owner account, with a nullable idempotency key, and kept a cached balance on the account that the payout action locked and trusted. Nothing in the database proved that what came in equalled what went out, a retry could post twice if the key was missing, and a payout could be approved against a stale cache. Money rows were also exposed to `CASCADE` deletes.

## Decision

- **`LedgerTransaction` and `LedgerEntry`.** One transaction is one business event, with a typed `kind` (`SALE`, `CONTRACT_PAYMENT`, `POOL_REDEMPTION`, `REFUND`, `PAYOUT` and others; the list is in [Commerce and ledger](../start-here/04-commerce-and-ledger.md#postings)). Its entries each debit or credit one `LedgerAccount` with a positive `amountMinor` (a CHECK); the `direction` (`DEBIT` or `CREDIT`) carries the sign.
- **Balanced at commit.** A deferred constraint trigger, `ledger_txn_balanced` (with `ledger_entry_balanced` on entries), calls `ledger_assert_transaction_balanced`. At `COMMIT` it requires at least two entries, total debits equal to total credits, and every account in the transaction's currency. The transaction and its entries must therefore be written in one Prisma transaction, with nested creates.
- **Immutable.** `ledger_transactions_immutable` and `ledger_entries_immutable` reject every `UPDATE` and `DELETE` (through `reject_mutation`); the audit tables have the same guard. A correction is a new transaction, for example a `REFUND` that mirrors the sale.
- **Idempotency.** `LedgerTransaction.idempotencyKey` is required and unique. It is the natural key of the event (for example `sale:<orderItemId>`), so a retried webhook or sweeper pass posts nothing twice.
- **Restrict edges.** A transaction points at its source (`paymentId`, `orderItemId`, `refundId` and so on), always `ON DELETE RESTRICT`, so a source row can never be deleted from under the ledger. Since December 2026 a CHECK, `ledger_transactions_links_match_kind`, says which sources each kind must name.
- **A small chart of accounts**, one account per owner, kind and currency (partial uniques): `PLATFORM` owns `GATEWAY_CLEARING`, `PLATFORM_REVENUE`, `TAX_PAYABLE` and `REFUNDS_PAYABLE`; `ORGANIZATION` and `MENTOR` own `EARNINGS_PAYABLE`; `USER` owns `CREDIT`. A CHECK ties the owner foreign key to the owner kind and the kind to the owner.
- **Derived balances.** There is no cached balance column. A balance is the sum of an account's entries. The payout guard locks the account row (`FOR UPDATE`) and then sums its entries, so two concurrent payouts cannot both spend the same earnings.

**Worked example (illustrative).** Ananya Desai buys a course from Demo Academy and pays ₹1,180.00. That is a debit of 118000 paise to the platform `GATEWAY_CLEARING` account, balanced by a credit of 18000 paise to `TAX_PAYABLE` and credits totalling 100000 paise to the seller's `EARNINGS_PAYABLE` and the platform's `PLATFORM_REVENUE`. How the 100000 paise splits is value kept in Notion (Elluminar / Business Model & Pricing). If code posted credits of only 117000 paise in total, the commit fails with `ledger transaction <id> is unbalanced: debits 118000 <> credits 117000`, and nothing is written.

The posting recipe for each event is in [Commerce and ledger](../start-here/04-commerce-and-ledger.md). The chart of accounts and recipes were proposed with this decision and are confirmed there against the code.

## Rejected

- **Keep one signed row per account and a cached balance.** Nothing proves the books balance.
- **A balanced check in application code.** A second writer or a script can skip it; a deferred trigger cannot be skipped.
- **A cached balance kept in step by triggers.** More moving parts than a sum over a small, indexed set; revisit if payouts get slow.
- **Allow edits for corrections.** Breaks audit; reversal transactions are the standard answer.

## Consequences

- **Amends 0006.** The payment state machine is unchanged (the order is bound to the payment by provider reference; transitions are compare-and-swap). What changes is what fulfilment, refund finalisation and payouts write: balanced transactions, keyed idempotently, instead of single rows.
- Fulfilment and the refund finaliser still call the provider outside the database transaction; only the ledger write is inside it.
- The ledger writers (fulfilment, refunds, subscriptions, mentor fees, payouts, licence credit) are rewritten in this pull request.
- Reads of earnings sum entries. An index on `(accountId, createdAt)` serves them.

## Revisit when

Payout volume makes the sum slow (add a cached balance, kept by the same trigger discipline), a second currency is added (accounts are already per currency), or tax treatment needs accounts the chart lacks.
