---
title: Commerce and ledger
type: explanation
status: live
last-reviewed: 2026-11-12
---

# Commerce and ledger

**Status:** describes the code after the schema rewrite ([ADR 0014](../decisions/0014-single-file-schema-rewrite.md),
[ADR 0016](../decisions/0016-double-entry-ledger.md)), on top of the payment state machine of
[ADR 0006](../decisions/0006-payment-state-machine.md). Prices, splits, commission and payout
shares are not in this repository: values kept in Notion (Elluminar / Business Model & Pricing).
Every number in the worked example below is invented for illustration.

## Pieces

| Piece | File |
|---|---|
| Cart and pricing (GST-inclusive, coupons, what may be sold) | `src/actions/cart.ts`, `src/lib/commerce/cart.ts`, `src/lib/commerce/pricing.ts`, `src/lib/commerce/totals.ts` |
| Checkout and browser confirmation | `src/actions/checkout.ts` |
| Fulfilment (enrolments, project instances, ledger, invoice) | `src/lib/commerce/fulfillment.ts` |
| The ledger: posting, accounts, balances, invoice numbers | `src/lib/commerce/ledger.ts` |
| The chart of accounts, posting recipes and idempotency keys | `src/lib/commerce/ledger-recipes.ts` |
| GST split and invoice amounts | `src/lib/commerce/gst.ts` |
| Razorpay adapter behind `PaymentProvider` | `src/lib/payments/` |
| Razorpay webhook and event processing | `src/app/api/webhooks/razorpay/route.ts`, `src/lib/commerce/razorpay-events.ts` |
| Refunds | `src/actions/refunds.ts`, `src/lib/commerce/refunds.ts` |
| Reconciliation of paid-but-unfulfilled orders | `src/lib/commerce/reconcile.ts` |
| Subscriptions | `src/actions/subscribe.ts`, `src/lib/commerce/subscriptions.ts` |
| Entitlements | `src/lib/commerce/entitlements.ts` |
| Enterprise licences, seats, credit pools | `src/actions/license.ts`, `src/actions/roster.ts`, `src/lib/enterprise/` |
| Credit-pool redemption | `src/lib/enterprise/credit.ts` |
| Mentor fee at a passed project | `src/actions/project-work.ts` |
| Payouts (manual) | `src/actions/ops.ts` |

## Money rules

- Amounts are `BigInt` paise; rates are basis points. Helpers are in `src/lib/money.ts`
  (`applyBps`, `minusBps`, `taxFromInclusive`). A rupee amount typed into a form crosses into
  paise in one place, `amountInputToMinor` (`src/lib/commerce/amounts.ts`), which rejects a
  third decimal instead of rounding it.
- Prices are GST-inclusive. The rate is `PlatformSettings.gstRateBps`, read by
  `getPlatformSettings` and `getGstRateBps` in `src/lib/commerce/pricing.ts`.
- Each order item snapshots its price, tax, tax rate, commission rate, platform fee and seller
  earnings at checkout (`src/actions/checkout.ts`). Later price or commission changes never
  alter a past order.

## Where the commercial values live

Two tables hold every business value that changes without a code change. Both are seeded; the
values themselves are kept in Notion (Elluminar / Business Model & Pricing).

- `PlatformSettings` is exactly one row (a `CHECK (id = 1)` in the migration). It holds the GST
  rate, the default commission, a Pro-plan commission, the default mentor payout share, whether
  prices include tax, the default refund window and a refund consumption cap, all in basis
  points or days. `getPlatformSettings` throws if the row is missing, so a money path never
  guesses a rate. Today the code reads `gstRateBps`, `defaultCommissionBps` and
  `defaultMentorPayoutBps`; the Pro commission, the tax-inclusive flag, the default refund window
  and the consumption cap are stored but no code reads them yet (the 30 percent course
  consumption rule in `requestRefund` is written into the action).
- `ProjectTierSetting` is one row per project tier: the share of a project's taxable revenue
  attributable to mentor time (`mentorAttributableBps`) and the review SLA.

Commission has three levels. `Organization.commissionBps` overrides it per organisation (the
migration limits it to 0..10000); otherwise `PlatformSettings.defaultCommissionBps` applies. The
mentor share of one assignment is `MentorAssignment.payoutBpsOverride`, else
`MentorProfile.payoutBps`, else `PlatformSettings.defaultMentorPayoutBps`. The seed reads its
commission values from `SEED_*` environment variables and fails without them
([`prisma/AGENTS.md`](../../prisma/AGENTS.md)); the old untyped `PlatformConfig` table no longer
exists.

## The ledger

Every movement of money is one `LedgerTransaction` with at least two `LedgerEntry` rows. An
entry has a positive `amountMinor` and a direction, DEBIT or CREDIT. There is no stored balance:
a balance is always a sum of entries.

**Accounts.** One `LedgerAccount` per owner, kind and currency, with the owner columns matching
`ownerKind` (a CHECK in the migration) and one partial unique index per owner kind. The chart of
accounts (`LedgerAccountRef` in `src/lib/commerce/ledger-recipes.ts`):

| Owner | Kind | Normal side | Holds |
|---|---|---|---|
| PLATFORM | GATEWAY_CLEARING | debit | Cash the gateway holds for us; falls when a payout or refund pays it out |
| PLATFORM | PLATFORM_REVENUE | credit | What the platform has earned, GST excluded |
| PLATFORM | TAX_PAYABLE | credit | GST collected and owed |
| PLATFORM | REFUNDS_PAYABLE | credit | In the enum and the CHECK; no recipe posts to it yet |
| ORGANIZATION | EARNINGS_PAYABLE | credit | What the platform owes a seller organisation |
| MENTOR | EARNINGS_PAYABLE | credit | What the platform owes a mentor |
| USER | CREDIT | credit | In the enum and the CHECK; no recipe posts to it yet |

`ensureLedgerAccount` finds or creates an account. Its insert skips on conflict instead of
raising, so two first postings for one owner cannot abort the surrounding transaction.
`ledgerAccountBalance` (one account) and `ledgerAccountBalances` (many, for read-only pages)
return credit minus debit. For GATEWAY_CLEARING that figure is negative while the platform holds
cash; nothing reads it as a balance today.

**Posting.** `postLedgerTransaction(tx, posting)` takes the transaction client, a `kind`, an
`idempotencyKey` and lines, and writes the header and entries. Three properties:

1. **Idempotent.** The header insert skips on the unique `idempotencyKey`. A second posting for
   the same business event returns `posted: false` and writes nothing, so a webhook, the browser
   and a retry can all reach it.
2. **Balanced.** Each recipe passes its lines through `finalizeLines`, which drops zero lines and
   throws `UnbalancedPostingError` for a negative or unbalanced set before the database sees it.
3. **One transaction with the business change.** Callers post inside the same `db.$transaction`
   that changes the order, refund or payout, so money and state commit together or not at all.

**What the database enforces**, in the "Hand-written invariants" section of
`prisma/migrations/0_init/migration.sql`, asserted by `tests/integration/schema.test.ts` and
`tests/integration/ledger-immutability.test.ts`:

- *Balanced at commit.* Deferred constraint triggers (`ledger_txn_balanced`,
  `ledger_entry_balanced`) call `ledger_assert_transaction_balanced` when the transaction
  commits. It requires at least two entries, equal debit and credit totals, and every account in
  the transaction's currency.
- *Closed at commit.* `ledger_entries_open_transaction_only` accepts an entry only in the database
  transaction that inserted its ledger transaction (savepoints included), so a later balanced pair
  cannot be added to a committed transaction.
- *Append-only.* `reject_mutation` runs before any UPDATE or DELETE on ledger transactions,
  ledger entries and the audit tables, and before a ledger account's owner, kind or currency
  changes or the account is deleted. A correction is a new transaction.
- *Positive amounts.* `ledger_entries_amount_positive` and `payouts_amount_positive`.
- *Unique idempotency key* on `ledger_transactions`.

A JavaScript check would only duplicate these, so there is none.

### Postings

Each row is a recipe in `src/lib/commerce/ledger-recipes.ts`. Keys come from `ledgerKeys`.

| Event | Kind | Key | Entries |
|---|---|---|---|
| Order item paid (`fulfillCapturedPayment`) | SALE | `sale:<orderItemId>` | Dr GATEWAY_CLEARING total; Cr TAX_PAYABLE tax; Cr seller EARNINGS_PAYABLE seller earnings; Cr PLATFORM_REVENUE the rest of the taxable amount (all of it for a platform-owned item) |
| Refund finalised (`finalizeRefund`) | REFUND | `refund:<refundId>` | The item's sale entries with every direction flipped |
| Subscription charge (`subscription.charged`) | SUBSCRIPTION_SALE | `subscription-sale:<paymentId>` | Dr GATEWAY_CLEARING amount; Cr TAX_PAYABLE tax; Cr PLATFORM_REVENUE taxable (`platformChargeRecipe`) |
| Licence payment recorded (`recordLicensePayment`) | SALE | `license-payment:<paymentId>` | Same as a subscription charge |
| Credit-pool redemption (`redeemFromCreditPool`) | SALE | `pool-redemption:<consumptionId>` | Dr PLATFORM_REVENUE seller earnings; Cr seller EARNINGS_PAYABLE seller earnings |
| Project passed (final verdict) | MENTOR_FEE | `mentor-fee:<projectInstanceId>` | Dr seller EARNINGS_PAYABLE (PLATFORM_REVENUE if the platform sold it) mentor fee; Cr mentor EARNINGS_PAYABLE mentor fee |
| Payout recorded (`recordPayout`) | PAYOUT | `payout:<payoutId>` | Dr EARNINGS_PAYABLE amount; Cr GATEWAY_CLEARING amount |

`MENTOR_FEE_REVERSAL`, `PAYOUT_REVERSAL` and `ADJUSTMENT` exist in the `LedgerTransactionKind`
enum; no code posts them yet.

### A worked example

All figures are invented to show the arithmetic; they are not the platform's commission, GST
share or mentor split. Assume an illustrative 18 percent GST (1800 basis points), an
illustrative seller commission of 11 percent (1100 basis points), and one course sold by a
creator organisation for a tax-inclusive price of Rs 1,180.00.

1. At checkout the item snapshots `totalMinor` = 118000 paise. `taxFromInclusive` gives
   taxable = 118000 x 10000 / 11800 = 100000 paise and tax = 18000 paise. The platform fee is
   11 percent of the taxable amount, 11000 paise, and the seller earns 89000 paise.
2. Razorpay captures Rs 1,180.00. `fulfillCapturedPayment` posts one SALE:

   | Account | Dr | Cr |
   |---|---|---|
   | Platform GATEWAY_CLEARING | 118000 | |
   | Platform TAX_PAYABLE | | 18000 |
   | Platform PLATFORM_REVENUE | | 11000 |
   | Creator organisation EARNINGS_PAYABLE | | 89000 |
   | **Total** | **118000** | **118000** |

   Replaying the webhook posts nothing: `sale:<orderItemId>` is already used.
3. Suppose instead the item were a project, and the invented tier setting attributes 40 percent
   of the taxable amount to mentor time and the mentor's share is 30 percent. When the mentor
   passes it, the fee is 30 percent of 40 percent of 100000, which is 12000 paise. MENTOR_FEE
   posts Dr organisation EARNINGS_PAYABLE 12000, Cr mentor EARNINGS_PAYABLE 12000. The
   organisation is now owed 77000 paise.
4. An admin records a payout for the organisation. `recordPayout` takes the account's row lock
   with `SELECT ... FOR UPDATE`, sums the account's entries inside the same transaction and
   refuses any amount above that sum: 77000 paise is accepted and 77001 is not. A second payout
   from the same account waits for the first to commit, so it sees the reduced balance. The
   PAYOUT posts Dr EARNINGS_PAYABLE 77000, Cr GATEWAY_CLEARING 77000.
5. If the course sale in step 2 is refunded, `refundRecipe` posts the step 2 table with debits
   and credits swapped, and the seller's account is reduced by the same 89000 paise.

### Invoices and GST

`nextInvoiceNumber` is the only source of tax-invoice (`INV`) and credit-note (`CN`) numbers: it
increments the series row, taking its lock, and returns `INV-<year>-<six digits>`. The two
`InvoiceSeries` rows are inserted by the migration, so a fresh database can issue invoices; a
missing series throws rather than reuse a number. `src/lib/commerce/gst.ts` splits tax into CGST
and SGST (odd paise to SGST) for an intra-state supply, or IGST when both state codes are known
and differ, and builds invoice lines. Fulfilment issues the tax invoice and `finalizeRefund`
issues the credit note, both inside their transactions.

## Payment state machine

**One `Payment` row per provider order.** It is created inside the order transaction and gets
its provider order reference once Razorpay returns. `(provider, providerOrderRef)` is unique,
and a CHECK (`payments_exactly_one_target`) says a payment belongs to exactly one of an order, a
subscription or a licence.

**The order is never taken from caller input.** Both entry points resolve it from the Payment
row:

- *Browser:* verify the signature, ask Razorpay for the order and require it paid in full, find
  the Payment by provider order reference, check the order belongs to the caller, fulfil. If
  Razorpay says not yet captured, return "pending".
- *Webhook:* verify the signature over the raw body; on `order.paid` or `payment.captured`, find
  the Payment by the entity's `order_id` and fulfil. A provider order we never created (for
  example a subscription charge) has no Payment row and is recorded as skipped. That is different
  from a capture on one of our orders that cannot be applied, which is an orphan (step 3 below),
  never skipped.

**Fulfilment transaction, in order:**

1. Load Payment and Order. The paid amount must equal `Payment.amountMinor` and
   `Order.totalMinor`, same currency. A mismatch writes nothing and alerts
   (`PaymentMismatchError`).
2. `UPDATE Order SET status = 'PAID' WHERE id = ? AND status IN ('PENDING_PAYMENT', 'FAILED',
   'EXPIRED')`. FAILED and EXPIRED are allowed because Razorpay can still capture on an order we
   gave up on, and the customer has paid.
3. If no row changed: a Payment already captured with the same provider payment reference means
   "already fulfilled", return success. Anything else is an orphan capture: record it, alert,
   and route it to refund.
4. Mark the Payment captured with its provider payment reference.
5. For each item, move `fulfillmentStatus` from PENDING to FULFILLED by compare-and-swap, grant
   access, and post the SALE entries.
6. Issue the invoice, convert the cart, create the notification. Send email after commit.

The row lock taken by step 2 decides between the webhook and the browser: the second caller
waits, sees the status has changed and gets zero rows. Both return success.

**Refunds.** Whole items only. `requestRefund` always asks for the item's full `totalMinor`, and
a partial unique index (`refunds_open_per_order_item_key`) allows one refund per order item in
REQUESTED, APPROVED, PROCESSING or PROCESSED. The admin decision is a compare-and-swap
`REQUESTED -> PROCESSING`. Then `executeRefund` asks Razorpay whether it already holds a refund
for this id and adopts it if so; otherwise it calls Razorpay with an idempotency key derived from
the refund id. A definite rejection moves it to FAILED; a timeout, a 5xx or a 409 "still in
progress" leaves it in PROCESSING. A 409 "different request with the same idempotency key has
already been processed" is a rejection, but only after one more lookup finds no refund to adopt
(`refundFailureVerdict` in `src/lib/payments/razorpay.ts`, `executeRefund`). One idempotent
`finalizeRefund` starts with a compare-and-swap from PROCESSING and, in one transaction, revokes
access, posts the REFUND reversal, restates the order, issues the credit note and notifies. It
is called from the action, from the `refund.processed` webhook and from the sweeper. If the
refund's amount is not the item's total, `finalizeRefund` throws instead of posting a partial
reversal.

**Subscriptions.** Confirmation looks the row up by provider subscription reference, checks the
user, and moves `INCOMPLETE -> ACTIVE` using the period Razorpay reports. Charge events never
revive a cancelled or expired subscription; the money is still recorded (a CAPTURED `Payment`
plus a SUBSCRIPTION_SALE posting) and an alert asks for a manual refund. A redelivered charge is
absorbed by the unique `(provider, providerPaymentRef)`. Entitlement requires
`currentPeriodEnd > now`.

Razorpay plan ids live in `PlanProviderRef`, one row per plan, provider, mode, interval and
currency (unique on all five). `subscribe` reads the mode from the key id (`rzp_test_` or
`rzp_live_`, `razorpayMode`), looks the row up, and on a miss creates the plan at Razorpay and
inserts the row with `skipDuplicates`, so two first subscribers converge on the stored id. A
test-mode plan id is therefore never sent to the live API.

**Coupons.** A coupon's scope is its `CouponScopeItem` rows, each of one kind (ITEM_TYPE,
COURSE, PROJECT, PLAN, ORGANIZATION; a CHECK makes exactly the matching column non-null).
`resolveCartPricing` turns them into three filters and `computeCartTotals` (`totals.ts`) applies
a coupon only to lines that pass all of them: item types, target ids, and seller organisations.
`Coupon.organizationId` is the authority for an organisation's own coupon: it fixes the seller
filter, and its scope rows can only narrow, never widen it. Redemptions count only orders in a
paid status, so abandoned checkouts do not consume caps.

**Payouts, credit pools and licences.** `recordPayout` (`src/actions/ops.ts`) pays only an
EARNINGS_PAYABLE account of an organisation or mentor. It locks the account row, sums its
entries, refuses an amount above the sum, then creates the `Payout` (PAID, MANUAL) and posts the
PAYOUT in the same transaction. `redeemFromCreditPool` locks the licence row, sums the pool's
consumption against its value at the current catalogue price, creates the consumption, grants
the enrolment or project instance, and posts the redemption so the seller earns what a retail
sale would pay. A manual licence payment requires a reference so a double submit is rejected by
the unique index, and is refused on a CANCELLED or EXPIRED licence: its first statement is a
compare-and-swap that accepts DRAFT (and activates it) or ACTIVE. Pilot activation is a
compare-and-swap from DRAFT. Seats enrol into a programme cohort only when they sit on an active
PROGRAM licence for that programme (`bulkEnrollSeats`).

**Mentor fee.** On a PASS verdict, `src/actions/project-work.ts` computes the fee from the order
item's taxable amount, `ProjectTierSetting.mentorAttributableBps` and the mentor's payout share
(above), and posts MENTOR_FEE in the same transaction that moves the instance to PASSED by
compare-and-swap. The unique key `mentor-fee:<projectInstanceId>` and the one-terminal-verdict
index mean a second verdict cannot pay twice. A project not bought through an order (a licence or
programme grant) pays no fee.

**Recovery.** A sweeper (`/api/cron/sweep`) retries failed webhook events, finishes refunds left
in PROCESSING, and asks Razorpay about orders about to expire
([Async and reliability](05-async-and-reliability.md)).

## Closed after pull request old#93 (hardening follow-ups)

- Razorpay SDK calls had no timeout. Each is now bounded (`withProviderTimeout` in
  `src/lib/payments/provider.ts`); a timeout is a `ProviderTimeoutError`, which every caller
  treats as "outcome unknown", never as a refusal.
- Every 409 from the refund endpoint was treated as unknown, so a reused idempotency key looped
  in PROCESSING for ever. The two 409s are now told apart (Refunds, above);
  `tests/integration/refunds.test.ts` covers both and the adoption of an existing refund.
- A manual licence payment could be recorded on a cancelled or expired licence, and seats from
  any licence of the organisation could be enrolled into a programme cohort (Payouts, credit
  pools and licences, above).

## Defects closed on 2026-11-11 (pull request old#93)

Kept so that a remnant of the old behaviour is recognised.

- `confirmCheckout` verified a signature over the provider's order and payment ids, then
  fulfilled whatever order id the caller sent, without checking the amount. A payment for a
  cheap order could be replayed against an expensive one.
- Fulfilment created a second `Payment` row and set orders paid from any status.
- The webhook found the order through `notes`; `payment.failed` marked the order FAILED although
  the buyer can retry on the same provider order.
- Refund approval had no compare-and-swap, no idempotency key and no failure path; the
  `refund.processed` webhook only flipped a status.
- `confirmSubscription` activated a caller-supplied subscription id; entitlement ignored the
  paid-for period.
- Payout balance was checked outside its transaction.
- `InvoiceSeries` rows existed only in the seed.
- Unpublished, private and suspended-seller items could be bought; tenant coupons discounted
  other tenants' items; abandoned checkouts consumed coupon caps.
- A cohort-seat order item carried both a course id and a cohort id, which the
  exactly-one-target constraint rejects, so cohort seats could not be bought.
- Completing a course moved the enrolment out of ACTIVE, which locked the learner out of the
  course they had just finished.

## Vendor notes

- Razorpay delivers webhooks at least once, in no guaranteed order, retries for 24 hours with
  backoff, and treats any non-2xx or a response slower than five seconds as a failure. The
  `x-razorpay-event-id` header identifies duplicates; it is stored in `WebhookEvent`.
- The webhook signature is an HMAC of the raw body with the webhook secret. The checkout
  signature is an HMAC of `order_id|payment_id` with the API key secret. They are different
  secrets. To rotate the webhook secret, set the old value as `RAZORPAY_WEBHOOK_SECRET_PREVIOUS`
  and the new one as `RAZORPAY_WEBHOOK_SECRET`, change it in the dashboard, then remove the
  previous value; both are accepted meanwhile.
- The webhook body is validated against `razorpayEventSchema`
  (`src/lib/payments/razorpay-event-schema.ts`). A signed body of a shape we do not recognise is
  stored as SKIPPED with the reason and answered 2xx: a retry would bring the same bytes.
- The Razorpay dashboard must be subscribed to `order.paid` and `refund.failed`. The handler
  accepts both `order.paid` and `payment.captured`, so the dashboard change need not be
  simultaneous with a deploy.
- Refunds are created over plain HTTPS, not the SDK: the SDK drops every header outside its own
  allowlist, including `X-Refund-Idempotency`.
- Razorpay answers 409 to a refund in two cases: another request with the same idempotency key
  is still in progress (retry later), or a different request with the same key was already
  processed (retrying cannot succeed). The response's description is what tells them apart.
- The SDK sets no timeout of its own; ours is eight seconds per call. The refund request has its
  own 20-second timeout.
- A failure no retry can fix (the provider's amount contradicts ours) is answered with 2xx and
  kept as a FAILED event: Razorpay disables a webhook whose deliveries fail for 24 hours.
