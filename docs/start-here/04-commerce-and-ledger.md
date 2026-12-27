---
title: Commerce and ledger
type: explanation
status: live
last-reviewed: 2026-12-27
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
| Cart and pricing (tax inside the price, coupons, what may be sold) | `src/actions/cart.ts`, `src/lib/commerce/cart.ts`, `src/lib/commerce/pricing.ts`, `src/lib/commerce/totals.ts` |
| Checkout, free enrolment and browser confirmation | `src/actions/checkout.ts` |
| Why a coupon does not apply; the totals the cart shows | `src/lib/commerce/coupon-problem.ts`, `src/lib/commerce/cart-summary.ts` |
| Fulfilment (enrolments, project runs, ledger, invoice) | `src/lib/commerce/fulfillment.ts` |
| The ledger: posting, accounts, balances, invoice numbers | `src/lib/commerce/ledger.ts` |
| The chart of accounts, posting recipes and idempotency keys | `src/lib/commerce/ledger-recipes.ts` |
| Invoices and credit notes; their numbers; who may read them | `src/lib/commerce/invoices.ts`, `src/lib/commerce/gst.ts`, `src/lib/commerce/invoice-number.ts`, `src/lib/commerce/invoice-access.ts` |
| Proformas: issuing, withdrawing, emailing; who may read them | `src/actions/proforma.ts`, `src/lib/commerce/proformas.ts`, `src/lib/commerce/proforma-access.ts` |
| Billing details, purchase orders and our bank account | `src/actions/billing.ts`, `src/lib/commerce/billing-details.ts` |
| Taking back a contract payment recorded by mistake | `src/lib/commerce/contract-reversal.ts` |
| Free trials | `src/actions/trial.ts`, `src/lib/enterprise/trials.ts` |
| Where a contract stands, and the notice of late payments | `src/lib/enterprise/contract-state.ts`, `src/lib/enterprise/contract-payments.ts` |
| Yearly sales against the GST registration limit | `src/lib/commerce/turnover.ts` |
| Course access: who holds it, from what, until when | `src/lib/learning/access-grants.ts` |
| Cohort seats and coupon uses under a lock | `src/lib/commerce/reservations.ts` |
| Razorpay adapter behind `PaymentProvider` | `src/lib/payments/` |
| Razorpay webhook and event processing | `src/app/api/webhooks/razorpay/route.ts`, `src/lib/commerce/razorpay-events.ts` |
| Refunds | `src/actions/refunds.ts`, `src/lib/commerce/refunds.ts` |
| Disputes: recording, holding, reversing a loss | `src/lib/commerce/disputes.ts`, `src/lib/commerce/dispute-rules.ts`, `src/lib/commerce/dispute-hold.ts`, `src/lib/commerce/sale-reversal.ts` |
| What a seller can be paid today, and the lines of a payout in words | `src/lib/commerce/payout-eligibility.ts`, `src/lib/commerce/payout-lines.ts` |
| Which refund rule a sale has | `src/lib/commerce/refund-rule.ts` |
| Reconciliation of paid-but-unfulfilled orders | `src/lib/commerce/reconcile.ts` |
| Subscriptions | `src/actions/subscribe.ts`, `src/lib/commerce/subscriptions.ts` |
| Entitlements | `src/lib/commerce/entitlements.ts` |
| Enterprise licences, seats, credit pools | `src/actions/license.ts`, `src/actions/roster.ts`, `src/lib/enterprise/` |
| Credit-pool redemption | `src/lib/enterprise/credit.ts` |
| Mentor fee per completed review | `src/lib/commerce/mentor-fees.ts` |
| Which projects can be bought yet | `src/lib/commerce/project-availability.ts` |
| Project runs: start, vacancies, locks | `src/lib/learning/project-runs.ts` |
| What a project can be refunded for | `src/lib/commerce/project-refund.ts` |
| How a run spends its included reviews, and one more allowed by staff | `src/lib/learning/review-rounds.ts` |
| What an author can put in a project, and what is missing before approval | `src/lib/learning/project-content.ts` |
| The commission an organisation sells at | `src/lib/commerce/commission.ts` |
| The lowest price of a project | `src/lib/commerce/project-price-floor.ts` |
| When a course can be refunded | `src/lib/commerce/course-refund.ts` |
| Asking for a refund, by the buyer or by staff | `src/lib/commerce/refund-request.ts` |
| Assigning, replacing and taking off a mentor | `src/actions/mentor.ts`, `src/lib/learning/mentor-assignments.ts` |
| Payouts: prepare, record as paid, cancel or fail | `src/actions/payouts.ts` |

## Money rules

- Amounts are `BigInt` paise; rates are basis points. Helpers are in `src/lib/money.ts`
  (`applyBps`, `minusBps`, `taxFromInclusive`). A rupee amount typed into a form crosses into
  paise in one place, `amountInputToMinor` (`src/lib/commerce/amounts.ts`), which rejects a
  third decimal instead of rounding it.
- The price is what the buyer pays, with any GST inside it. The rate is `PlatformSettings.gstRateBps` when
  `gstRegistered` is true and 0 when it is not, read by
  `getPlatformSettings` and `getGstRateBps` in `src/lib/commerce/pricing.ts`.
- Each order item snapshots its price, tax, tax rate, commission rate, platform fee and seller
  earnings at checkout (`src/actions/checkout.ts`). Later price or commission changes never
  alter a past order: once it is paid, a trigger refuses any change of a line except its delivery status and refund date.
- Each order item also keeps the version of the refund rules it was sold under (`refundRuleVersion`). `projectRefund` and
  `courseRefundBlocker` judge it by that version, and an unknown one is an error.

## Where the commercial values live

Two tables hold every business value that changes without a code change. Both are seeded; the
values themselves are kept in Notion (Elluminar / Business Model & Pricing).

- `PlatformSettings` is exactly one row (a `CHECK (id = 1)` in the migration). It holds the GST
  rate, the default commission, whether the platform is registered for GST, its details as printed on
  invoices, which may be empty, and the GST turnover limit. `getPlatformSettings` throws if the row is
  missing, so a money path never guesses a rate. Two rules are in the code and not here: prices include
  tax, and a course is refunded only up to 30 percent consumption (`courseRefundBlocker`).
- `MentorFeeRate` is one row per tier and review kind: what a mentor earns for one completed review.

Commission has two levels. `Organization.commissionBps` overrides it per organisation (the
migration limits it to 0..10000); otherwise `PlatformSettings.defaultCommissionBps` applies. The platform's
own organisation (`Organization.isPlatform`, at most one) keeps the whole taxable amount whatever is stored
on it: `sellerCommissionBps` is the only reader of the override. A mentor's
fees are copied from `MentorFeeRate` to `MentorAssignment` when the mentor is assigned. The seed reads its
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
| PLATFORM | TAX_PAYABLE | credit | GST collected and owed; unused while the platform is not registered |
| PLATFORM | TAX_DEDUCTED | debit | Income tax that colleges and companies kept back from a payment and pay to the government for us (TDS). Nothing posts against it yet |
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
- *Links match the kind.* `ledger_transactions_links_match_kind` (table below), from the migration `ledger_kinds`.

A JavaScript check would only duplicate these, so there is none.

### Postings

Each row is a recipe in `src/lib/commerce/ledger-recipes.ts`. Keys come from `ledgerKeys`.

| Event | Kind | Key | Entries |
|---|---|---|---|
| Order item paid (`fulfillCapturedPayment`) | SALE | `sale:<orderItemId>` | Dr GATEWAY_CLEARING total; Cr TAX_PAYABLE tax; Cr seller EARNINGS_PAYABLE seller earnings; Cr PLATFORM_REVENUE the rest of the taxable amount (all of it for a platform-owned item) |
| Refund finalised (`finalizeRefund`) | REFUND | `refund:<refundId>` | The item's sale entries with every direction flipped; for half a project, that share of each (`splitSale`) |
| Refund failed after it was finalised | ADJUSTMENT | `refund-failed:<refundId>` | The entries that the refund had taken back, again |
| Dispute lost, per order item still sold (`disputes.ts`) | CHARGEBACK | `dispute-lost:<disputeId>:<orderItemId>` | The item's sale entries with every direction flipped, or the half that a half refund had left |
| Dispute lost on a subscription charge | CHARGEBACK | `dispute-lost:<disputeId>:<paymentId>` | The charge's posted entries with every direction flipped |
| Subscription charge (`subscription.charged`) | SUBSCRIPTION_SALE | `subscription-sale:<paymentId>` | Dr GATEWAY_CLEARING amount; Cr TAX_PAYABLE tax; Cr PLATFORM_REVENUE taxable (`platformChargeRecipe`) |
| Licence payment recorded (`recordLicensePayment`) | CONTRACT_PAYMENT | `license-payment:<paymentId>` | Same as a subscription charge; tax the buyer deducted is Dr TAX_DEDUCTED beside the cash |
| Credit-pool redemption (`redeemFromCreditPool`) | POOL_REDEMPTION | `pool-redemption:<redemptionId>` | Dr PLATFORM_REVENUE seller earnings; Cr seller EARNINGS_PAYABLE seller earnings |
| Review completed, whatever its decision (`postMentorFee`) | MENTOR_FEE | `mentor-fee:<projectReviewId>` | Dr PLATFORM_REVENUE fee; Cr mentor EARNINGS_PAYABLE fee |
| Payout paid (`recordPayoutPaid`) | PAYOUT | `payout:<payoutId>` | Dr EARNINGS_PAYABLE amount; Cr GATEWAY_CLEARING amount |
| Licence payment taken back (`reverseLicensePayment`) | CONTRACT_PAYMENT_REVERSAL | `license-payment-reversed:<paymentId>` | The payment's posted entries with every direction flipped |

**What each kind names.** A row can never be corrected, so it names its cause by foreign key and not only in its
key. The CHECK `ledger_transactions_links_match_kind` refuses a missing link and any link not in this table:

| Kind | Must name | May name |
|---|---|---|
| SALE | payment, order item | |
| CONTRACT_PAYMENT, CONTRACT_PAYMENT_REVERSAL | payment (which names the licence) | |
| POOL_REDEMPTION | redemption (`poolRedemptionId`, unique) | project run |
| SUBSCRIPTION_SALE | payment, subscription | |
| REFUND | payment, order item, refund | |
| CHARGEBACK | payment, dispute, and either an order item or a subscription | |
| MENTOR_FEE | review, project run | |
| PAYOUT | payout | |
| ADJUSTMENT | the order item, when it names a refund | anything but a review or a redemption |

A new kind is refused until a migration adds it to that CHECK. Taking back a redemption, a mentor fee or a payout has
no kind, because no code does it.

### A worked example

All figures are invented to show the arithmetic; they are not the platform's commission, GST
share or mentor split. The platform is taken to be registered for GST. Assume an illustrative 18 percent GST (1800 basis points), an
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
3. Suppose instead the item were a project whose invented fee for a final review is Rs 120.00. When
   the mentor completes that review, whether the learner passes or fails, MENTOR_FEE posts
   Dr platform PLATFORM_REVENUE 12000, Cr mentor EARNINGS_PAYABLE 12000. The organisation is still
   owed 89000 paise.
4. Once the sale is 45 days old, an admin prepares a payout for the organisation. `preparePayout` takes the
   account's row lock with `SELECT ... FOR UPDATE`, lists every entry that can be paid now and adds them up: one line,
   89000 paise. The admin pays it at the bank and enters the reference. The PAYOUT then posts
   Dr EARNINGS_PAYABLE 89000, Cr GATEWAY_CLEARING 89000.
5. If the course sale in step 2 is refunded, `refundRecipe` posts the step 2 table with debits
   and credits swapped, and the seller's account is reduced by the same 89000 paise.
6. If the item were a project refunded by half, `splitSale` takes 59000 of the 118000 paise: tax 9000, the
   seller 44500, the platform 5500. Tax and the seller's part round down when they do not divide, so the
   platform bears the odd paisa and the two halves add up to the sale.

**The platform's own project.** Suppose the platform's own organisation sells a project for the same
Rs 1,180.00. The item snapshots a platform fee of 100000 paise and seller earnings of 0, and the SALE has
three entries, with no seller account:

| Account | Dr | Cr |
|---|---|---|
| Platform GATEWAY_CLEARING | 118000 | |
| Platform TAX_PAYABLE | | 18000 |
| Platform PLATFORM_REVENUE | | 100000 |

A refund or a lost dispute posts the same three the other way round, so all three return to 0. Mentor fees
come out of PLATFORM_REVENUE as for any project. When such an item is taken from a credit pool nothing is
posted, because the licence payment was platform revenue already.

### Invoices and GST

**One switch.** `PlatformSettings.gstRegistered` says whether the company is registered for GST. It is
false until someone turns it on, because an unregistered supplier may not charge or show tax. While it is
false `getPlatformSettings` returns a rate of 0 whatever rate is stored, so checkout, subscriptions,
licence payments, credit pools and the project price floor compute no tax, no TAX_PAYABLE entry is posted,
and no screen, email or document mentions any. A CHECK refuses to turn it on before the legal name,
address, GSTIN, state and service code are on record.

`issueInvoice` (`src/lib/commerce/invoices.ts`) issues one document for a paid order, a subscription charge
or a licence payment, inside the transaction that records the payment, so exactly once. It could also run
before the payment, which is then attached to it, but nothing does that: a college that needs a paper first gets a
proforma (below).

| | Not registered | Registered |
|---|---|---|
| Kind and title | `INVOICE`, "Invoice" | `TAX_INVOICE`, "Tax invoice" |
| Supplier | Legal name, address, CIN, email, phone, website | The same, with GSTIN and service code (SAC) |
| Buyer | Name, and address and purchase-order number where known | The same, with GSTIN where known, and state |
| Tax | None | CGST and SGST within one state (odd paise to SGST), IGST between two (`gst.ts`) |

A CHECK on `invoices` enforces the two columns. The supplier's details are copied from `PlatformSettings`
to each document. They are set through the seed (`SEED_SELLER_*`, listed in `.env.example`) and are never
in git: values kept in Notion (Elluminar / Legal, Tax & Compliance). Our bank account is printed on proformas only;
staff enter it at `/admin/company`.

**Numbers.** `nextInvoiceNumber` is the only source: `INV-2627-000001` is the first invoice of April 2026 to
March 2027, and credit notes count separately as `CN-2627-000001`. The financial year is taken in Indian
time. The series row is created or incremented in one statement and stays locked until the transaction
ends, so numbers have no gaps. A number over 16 characters is refused.

**Nothing is guessed.** The sale completes, no invoice is issued and Sentry is told when a supplier detail
is missing, when a registered supplier does not know the buyer's state, or when the order was priced before
the switch changed (its lines and the supplier would disagree about tax). Nothing issues these later, so
set the supplier's details before the first sale. A contract payment is the exception: it is
refused until its invoice can be issued. Checkout and subscribe accept a state or a GSTIN, but no
screen asks for them yet, so GST cannot be switched on in practice until one does (issue #24).

**Credit notes.** A refund of an invoiced item, a lost dispute or a contract payment taken back issues one that copies the parties, states
and tax of the invoice it corrects and points at it (`correctsInvoiceId`). Razorpay can accept a refund and
report later that it failed. The sale is then posted again and the credit note is marked void (`voidedAt`): it
keeps its number and row, the document says that it is void, and a later refund issues a new one. A sale that was never invoiced gets none.

**Proformas.** Before a college or company pays, staff issue a proforma from the contract's page
(`/admin/licenses/[licenseId]`): a request for what is left to pay of the confirmed value, with a due date and our bank
account. It is a row of its own table with its own numbers (`PRO-2627-000001`), posts nothing and is no sale. A
trigger makes it final; a new version replaces it and the old one stays readable at `/proformas/[proformaId]`. It is
refused, with the reasons, while a fact it needs is missing. One button emails it to the billing contact and another
sends a reminder, each at most once a day. Why, and every special case:
[ADR 0025](../decisions/0025-billing-a-college.md).

**The document** is the page `/invoices/[invoiceId]`, which the reader prints or saves as a PDF. It renders
only the stored row, which a trigger makes final, so there is no file to generate, store, retry or lose. `findReadableInvoice` lets in the
buyer, and the owners and admins of the organisation that bought. Orders, Billing and the licence page link to it.

**The registration limit.** The daily job adds up the payments received since 1 April (live and manual,
refunds not taken off) and tells staff, weekly, from 75 percent of `PlatformSettings.gstTurnoverLimitMinor`,
which defaults to the public figure of Rs 20 lakh (`src/lib/commerce/turnover.ts`). The legal limit counts
all of the company's sales, and this sees only the ones made here.

**To be confirmed by the company's accountant:** the wording and fields of both documents, the service
code, that the general limit applies to a site that also sells other creators' work, and whether money
received before registration needs anything more.

## Disputes

A dispute (chargeback) is a customer's bank challenging a payment. Each is one `PaymentDispute` row, moved
on by Razorpay's `payment.dispute.*` events. The event's name gives the status, because "action required"
carries an open dispute.

| From | Event | To | Effect |
|---|---|---|---|
| (none) | any | the event's status | The row is created. Staff are told the amount, reason and reply date |
| OPEN, UNDER_REVIEW | `under_review`, `created` or `action_required`, not older than the last | UNDER_REVIEW or OPEN | The hold stays. A return to OPEN tells staff again, with the new date |
| OPEN, UNDER_REVIEW | `won`, whenever it arrives | WON | The hold ends. Nothing else changes |
| OPEN, UNDER_REVIEW | `closed`, whenever it arrives | CLOSED | `CLOSED_WITHOUT_RESULT`: held for staff, because Razorpay closes a fraud dispute both when it accepts the merchant's details and when the merchant refunded |
| OPEN, UNDER_REVIEW | `lost`, whenever it arrives | LOST | The sale is reversed and `settledAt` is set |
| WON, LOST, CLOSED | the same or an older event | unchanged | Nothing |
| WON, LOST, CLOSED | a newer event that disagrees | unchanged | `CHANGED_AFTER_DECISION`: held for staff |

**The hold** (`HOLDING_DISPUTE_WHERE`) lasts while a dispute is undecided, lost but not yet reversed, or
waiting for a person who has not decided. Meanwhile no refund of that payment can be requested or approved, and the seller's
share is not paid out. Access stays open. Starting a refund and applying a dispute both lock the payment
first, so each sees the other.

**A refund already on its way.** In PROCESSING, Razorpay is asked whether it holds the refund. If it does,
the refund is finished. If it does not, it is not sent while the dispute is undecided; it goes out if the
dispute is won, and fails if the bank took all that was left of the payment. If the bank took only a part, it
keeps waiting and staff are told. A loss waits for that answer, and the sweeper then settles it.

**Lost.** The amount Razorpay took must equal what was left of the payment after refunds. Then one
transaction claims `settledAt`, posts a CHARGEBACK for each item still sold, ends only the access and the
unfinished project run that came from it, closes any open refund request, restates the order, issues one
credit note and tells the learner and staff. The seller gives back their share even if it was paid out, so
their balance can go below zero. Mentor fees are never touched. For a subscription, the charge is reversed;
the membership ends, and its mandate is cancelled at Razorpay, only if no later charge has been paid. The
mandate stays on the dispute (`mandateToCancel`) until Razorpay confirms, and the sweeper tries again hourly.

**Left to staff**, with nothing reversed and the hold on (`DisputeStaffReason`): the amount differs (a
partial dispute, or a customer paid twice), the payment is unknown, the payment was for a licence, Razorpay
closed the dispute without a result, or it contradicted a decision. An unknown payment is looked for again on every sweep.

**What staff can record** on `/admin/disputes`, once each, with a note and an audit row
(`src/lib/commerce/dispute-decision.ts`). The dialog shows what Razorpay says about the dispute and the
payment today, and nothing can be recorded while Razorpay calls the dispute open.

- *The customer did not get this money back*: the hold ends and nothing else changes. Refused when Razorpay
  reported money as taken, or shows more refunded on the payment than our finished refunds.
- *The customer got all of it back*: the same one-time reversal as a loss. Refused unless the disputed amount
  is exactly what was left of the payment, and for licences. An approved refund that waits for the hold is
  failed with it, but only when Razorpay confirms that it does not have it.

The finding has its own columns (`staffDecision`, who, when, `staffNote`); Razorpay's status never changes. A
newer event that disagrees brings the hold back. A part of a payment fits neither answer: it stays on hold
until a developer corrects the books.

Razorpay's dispute events carry no fee, so none is recorded.

**Example** (same invented figures). The buyer's bank takes back the Rs 1,180.00 of step 2 after the
payout of step 4. CHARGEBACK posts Dr TAX_PAYABLE 18000, Dr PLATFORM_REVENUE 11000, Dr seller
EARNINGS_PAYABLE 89000, Cr GATEWAY_CLEARING 118000. The seller's balance goes from 0 to -89000 paise. Their
next sale of the course brings it to 0, and the one after that can be paid out.

## What a seller can be paid

Nobody types an amount. A payout lists the ledger entries it pays (`PayoutItem`), and its amount is their sum
([ADR 0034](../decisions/0034-payout-lines.md)). An entry is one of these:

- **Waiting**: a sale under `SELLER_PAYOUT_WAIT_DAYS` (45) days old, on hold for a dispute, or being
  refunded. UPI customers have 45 days to dispute; a card dispute can come later, and is then taken from
  the next payout. Also a seat in a cohort (`seatWaits`) until the cohort has started and its buyer can't ask for a refund any
  more. A seat of a cancelled cohort waits until its refund is sent, or refused or closed by staff. Whoever completed the course keeps it, so
  their seat waits 45 days from the cancelling; if they ask for the money later, it is taken from the next payout.
- **Ready**: every other sale, mentor fees, and whatever was taken back. What was taken back never waits, so half a refund
  of a sale that is still waiting lowers the next payout before the sale itself is paid. A sale that came back in
  full and what took it back are both ready, and cancel out.
- **In a payout**: listed by a prepared or paid one. An entry is never in two.

| Step | What happens |
|---|---|
| Prepare (`preparePayout`) | Every ready entry becomes a line of a DRAFT payout. Nothing is posted. At zero or less there is no payout; the entries wait. If one is prepared already, that one is returned |
| Pay | Staff send the money at the bank |
| Record as paid (`recordPayoutPaid`) | The bank reference is stored, the payout is PAID and the PAYOUT is posted. A PAID payout is final |
| Cancel, or the transfer failed (`releasePayout`) | CANCELLED or FAILED. Its lines are released, so the next payout lists their entries again |

A refund or a lost dispute between preparing and paying changes nothing in the prepared payout and is a minus line of the
next one. If a sale in a prepared payout goes on hold, the admin page says so: staff cancel it if the money has not left
yet, and record it if it has. The warning stays after the refund or the loss, until the entry that took the sale back is in a
paid payout. A sale that was paid out and is disputed later holds back nothing else; a loss is taken from the
next payout, so the balance can go below zero.

The studio's earnings page and the mentor's page show each payout with its lines. A payout from before December 2026 has none;
its own ledger entry is a minus line of the account's next payout. A paid transfer that the bank returns later has no way
back yet: a developer has to correct the books.

`PAYABLE` in `src/lib/commerce/payout-lines.ts` says for every kind of ledger transaction whether its earnings wait like a
sale, are ready at once or are not payable. Leaving out a new kind is a type error, and money of a kind that is not payable
stays waiting.

## The price before a discount

What is struck through beside a price is the lowest price of the 30 days before the reduction, never the
figure the seller typed (`priorPrice` in `src/lib/commerce/price-history.ts`). It comes from `PricePeriod`, which
triggers write when a price changes or its item goes on or off sale; time off sale does not count. Without a higher price in those 30 days no discount is shown. The cart shows the
lowest listed price of the last 30 days for each item with a coupon or a member discount
(`src/lib/commerce/lowest-prices.ts`). Why:
[ADR 0026](../decisions/0026-consumer-rules-2027.md).

## Payment state machine

**One `Payment` row per provider order.** It is created inside the order transaction and gets
its provider order reference once Razorpay returns. `(provider, providerOrderRef)` is unique,
and a CHECK (`payments_exactly_one_target`) says a payment belongs to exactly one of an order, a
subscription or a licence.

**Test and live money never mix.** A payment, a subscription and a webhook event each store the
provider account they belong to (`mode`), read from the key id by `PaymentProvider.mode()`. All
environments may share one database, so this matters: a capture from one account cannot pay for an order
of the other (`PaymentModeMismatchError`, a permanent failure), the sweeper handles only its own
account's events, refunds and orders, and a refund cannot be approved with the wrong keys.

**The order is never taken from caller input.** Both entry points resolve it from the Payment
row:

- *Browser:* verify the signature, ask Razorpay for the order and require it paid in full, find
  the Payment by provider order reference, check the order belongs to the caller, fulfil. If
  Razorpay says not yet captured, return "pending".
- *Webhook:* verify the signature over the raw body; on `order.paid` or `payment.captured`, find
  the Payment by the entity's `order_id` and fulfil. A provider order we never created (for
  example a subscription charge) has no Payment row and is recorded as skipped. That is different
  from a capture on one of our orders that cannot be applied, which is an orphan (step 4 below),
  never skipped.

**Fulfilment transaction, in order:**

1. Load Payment and Order. The paid amount must equal `Payment.amountMinor` and
   `Order.totalMinor`, same currency. A mismatch writes nothing and alerts
   (`PaymentMismatchError`).
2. Lock the buyer, then the order. If the buyer already has something in it, if something was taken off sale, or if it had
   expired and its buyer has since used the coupon as often as they may, hold the payment for a refund instead (below)
   and stop.
3. `UPDATE Order SET status = 'PAID' WHERE id = ? AND status IN ('PENDING_PAYMENT', 'FAILED',
   'EXPIRED')`. FAILED and EXPIRED are allowed because Razorpay can still capture on an order we
   gave up on, and the customer has paid.
4. If no row changed: a Payment already captured with the same provider payment reference means
   "already fulfilled", return success. Anything else is an orphan capture: record it, alert,
   and route it to refund.
5. Mark the Payment captured with its provider payment reference, and lock the cohorts in id order.
6. For each item, move `fulfillmentStatus` from PENDING to FULFILLED by compare-and-swap, grant
   access (`grantCourseAccess`) or create the project run, and post the SALE entries.
7. Issue the invoice if it can be, create the notification. Send email after commit. What was sold leaves the
   buyer's active cart, before the grants; a line added since stays (`takeSoldLinesFromCart`).

The order's row lock decides between the webhook and the browser: the second caller
waits, sees the status has changed and gets zero rows. Both return success.

**Orders with nothing to pay.** A free course or cohort seat, or a cart that a coupon takes to zero, completes
without Razorpay. `createCheckout` prices it from the database like any other order, and
`fulfillFreeOrder` creates the order, moves it to PAID and gives access in one transaction, through the
same code as a paid order. It never waits as an unpaid order.

- *No money rows.* There is no `Payment`, no ledger transaction and no invoice, because no money moved
  and nothing was billed. The order and its items (price, discount, total zero) are the record, with the
  `CouponRedemption` if a coupon was used. Screens show such an order as "free".
- *Only at zero.* The move to PAID requires, in its `where`, the buyer's own pending order with a stored
  total of zero, no payment, no item above zero and no project. Nothing the caller sends sets a price.
- *Once.* The buyer's `users` row is locked first, so a repeat click or a second tab never enrols twice.
  It normally gets the finished order back; a late request from the cart can find the cart already empty and
  is told so.
- *The button.* "Enrol for free" on the course page sends one course or cohort (`freeItem`). If
  that same course or cohort is in the cart it is taken out; everything else in the cart stays. It passes every rule of buying: signed in, 18 or older and terms accepted, on sale, an approved
  studio, not already bought, a free seat. A course whose author switched self-paced access off is joined only
  through a cohort, whatever its own price says; that also holds for paid courses.
- *Afterwards.* There is nothing to refund, so no refund window is set and no refund is offered. Without a
  payment there is nothing to dispute. The studio's sales figures leave free items out. 
- *Leaving.* A student can leave what they joined at a list price of zero (`leaveFreeCourse`). Only that grant ends, with the
  reason LEFT; progress and every other grant stay, and joining again makes a new order and a new grant on the same
  enrollment. What a coupon took to zero can't be left, because joining again would need the coupon again.

**Projects that cannot be bought yet.** A project that needs a live defense (`hasDefense`: every
Capstone and Flagship, and a Sprint that asks for one) is shown as "Coming soon" until the owner puts it on
sale. `isProjectComingSoon` is asked by every path that
starts a run: adding to the cart, pricing and checkout, the credit pool, adding a programme item and the
programme fan-out. Setting `LIVE_DEFENSE_AVAILABLE` to true in that module opens all of them. Runs that
already exist carry on. A programme that already contains such a project still enrols its learners: they
get everything else, and the person enrolling is told which project was left out. Enrolling them again
once it is available fills it in. No path redeems a subscription credit for a project today.

A project is priced at exactly the mentor level chosen. A level without an active price is refused at
the cart and at checkout, never charged at the base price. A cart that already holds a project of either
kind cannot check out until it is removed.

**The lowest price of a project.** The mentor is paid per review whatever the learner paid, so a project
line is refused when its net amount (after every discount, without GST) is below the most its mentor can
earn within the price: (included reviews - 1) x checkpoint fee, plus the final fee, plus twice the
defense fee if there is one, because a failed defense can be repeated once. Self-checks cost nothing. `projectNetBlocker` decides when the seller sets a price,
when the project is sent for approval, when it is added to the cart, at checkout and in the credit pool. The
order item stores the version it was judged with, and the run it starts gets the same version, so one published
between checkout and payment cannot add reviews nobody paid for. While a version waits for staff, a new price has to
cover that one too ([ADR 0027](../decisions/0027-project-versions.md)). Anything in the cart that is no longer for
sale is named there and stops the checkout until the buyer removes it. So a free project and a coupon that takes a project to zero are refused;
courses are not affected. A missing fee rate refuses the sale and is reported to Sentry. Neither the
seller nor the buyer is told an amount.

**The live defense.** After everything the mentor marks is handed in, the mentor or staff plan it with a link
(`planDefense`), and both join through `/join/defense/<run id>`. The mentor records PASS or FAIL with a reason
(`recordDefense`), which completes a DEFENSE review and pays its fee once. The student or the mentor can report that it did
not take place (`reportDefense`). `defensePlan` says whether the student has another one to come, and staff can allow one
more (`allowDefense`), which the platform pays for. A PASS needs a passed one, and a FAIL waits while a student who did their
part has one to come. The rules: [ADR 0040](../decisions/0040-calls-and-defence.md).

**When work starts, and how many reviews are included.** Handing in work, reviewing it and giving a verdict
all wait for the kickoff time, the moment the full refund ends, so no fee can be earned on a project that
is then refunded for free. A run has the number of paid reviews that its version of the project includes, 2 by
default for the whole project, counted on the run, so a new mentor does not start the count again. The last
one is always the final marking; the others are for the steps a mentor reviews, each of which is sure of its
first (`reviewPlan`). Work handed in after that waits for the final marking. Steps that the student checks
alone open no review and earn no fee. A FAIL needs every reviewed step done, or a due date that passed, and no review waiting; the final
marking never waits for a self-check (`stepsToMark`). Staff can
allow one more review on the admin projects page (`grantReviewRound`): for a step, or after a FAIL, which
opens the run again. A failed run whose student was enrolled again on another licence moves to that one then, if it has
a mentored run left (`fundReopening`). `ProjectRun.extraReviews` counts them and the audit log keeps who and when. Why:
[ADR 0021](../decisions/0021-project-reviews-and-frozen-runs.md).

**When a project can be refunded.** `projectRefund` (`src/lib/commerce/project-refund.ts`) decides, for the
student's pages, for `requestRefund` and again at approval. The first line that fits counts:

| State of the run | Back |
|---|---|
| Over (passed, failed, withdrawn, refunded) | Nothing |
| The mentor missed the kickoff and none has been HELD since | Everything |
| Not started: the kickoff time is ahead, came while there was no mentor, or was cancelled and has no new time | Everything |
| No mentor for 7 days or more, until a new one is assigned | Everything |
| Started, and no mentor review completed | Half of what was paid for the item |
| A mentor review completed, whatever it decided | Nothing |

Approval judges the request as of the moment it was made, so a learner who asked in time does not lose
the refund while staff decide, and refuses when the amount is not the one requested. While a request is open,
no mentor can be assigned or replaced, no kickoff moved or reported, no work handed in or reviewed and no
verdict given. The page sends the amount it showed, and nothing is requested if it has changed. Fees the mentor
already earned stay paid, at the platform's cost. The run becomes REFUNDED, also after half, and its open reviews
and calls are cancelled. A run with nothing paid for it (a licence, a programme, a staff grant) has no refund:
staff withdraw it after 7 days without a mentor (`withdrawInstance`). Why:
[ADR 0023](../decisions/0023-stopping-a-project.md).

**Changing a kickoff.** Staff or the assigned mentor move it (`rescheduleKickoff`; a mentor at most 30 days
ahead), and only staff cancel it (`cancelKickoff`), while its time has not passed and no refund is open. A new time is never earlier than the one the learner was last
given, including a cancelled one (`promisedKickoffAt`); `replaceMentor`
applies the same rule. So the learner's right to a full refund before the start can only get longer. A later kickoff also moves the
due date so the full duration still follows it. A cancelled kickoff leaves no time: work stays closed and
the refund open until a new one is set.

**The kickoff call.** Staff or the assigned mentor save its meeting link (`setKickoffLink`) on the mentor's
assignment, so it ends when that mentor leaves and the next one adds their own. Pages, emails and calendar
entries carry `/join/kickoff/<run id>` instead, which checks on each visit that the person is the student or
the mentor, that no refund is open, and that it is between 15 minutes before the start and an hour after it
(`resolveKickoffJoin`). Each time that was planned is a `LiveSession` row, which says what became of it. The refund rules read
the time on the run, `mentorKickoffAt`, which every action keeps equal to the rows
([ADR 0040](../decisions/0040-calls-and-defence.md)).

**Whether it was held.** After the kickoff time the mentor reports that it was held, or who did not come, and
staff can correct it (`recordKickoffOutcome`). A mentor waits 15 minutes before reporting the student absent.
The student and, for a missed one, staff are told. There is no fee for a kickoff. A mentor cannot
report their own absence once a mentor review is completed; staff can. A missed one can get a new
time (`kickoffMoveBlocker`), and so can one whose time came while a refund was open that was not paid. Staff can
correct a report also after the new time is set, until that time comes (`earlierCorrection`). For a missed one the run keeps the time that was missed:

- *The mentor did not come* (`mentorMissedKickoffAt`): the full refund is open and work and reviews are closed
  until a kickoff is reported as held. The due date moves by the days from each time to the next.
- *The student did not come* (`studentMissedKickoffAt`): one free new call. The project stays started, so the
  refund, the due date and the work go on as they were.

When a request is rejected, or a failed refund is closed because the student keeps the project, the due date moves by the
days it was on hold and waiting reviews are due 3 days from then (`resumeAfterRefund`).

**When a course can be refunded.** `courseRefundBlocker` decides, when the learner asks and again at
approval as of the moment they asked: inside the window, at most 30 percent of the lessons completed, the
course not completed, and a cohort not started. The Orders page and the course page print the answer of the same function
(`courseRefundTerms`), to the minute. What we do to a cohort only ever adds to it. A cancelled cohort is always refunded whole.
Whoever ordered before a move (`CohortMove`) can ask until the latest of these, so a later move never takes back what an
earlier one gave, and moves don't add up:

- the end of what they were sold: their window or the start they ordered for, whichever came first;
- the start that each move since then set;
- 7 days after each move.

The start itself ends nothing for them then; the 30 percent and a completed course still do. Example: sold until 24 January for
1 March, moved on 11 January to 12 January: the refund still ends on 24 January. Whoever ordered before a move and pays after
it is told with the payment (`movedBeforePayment` in `fulfillment.ts`), in the notice and the receipt.

**A refund that staff start.** `askForRefund` (`src/lib/commerce/refund-request.ts`) makes every request of a person, under the
payment's lock. A buyer has the rules above. Staff start one from an order or a person's page (`startRefund`) for the whole
item, whatever its rules say, with a reason that the buyer reads, and never for an order of their own. It is stored with the reason
GOODWILL and the staff member as `requestedById`, by which `isStartedByStaff` knows it, waits on the Refunds page and is sent
like any other. The buyer hears of it once, when it is sent. A project stops as with a buyer's request; one that has its result
keeps it, and an open appeal is decided first. The time during which such a refund held a project that did not pass doesn't
count against the 14 days to appeal (`appealDeadline`).

**When a cohort is for sale.** `cohortSaleBlocker` (`src/lib/commerce/cohort-seats.ts`) is the one rule for the course page,
the cart, the checkout under the cohort's lock, "Notify me" and the studio: open, before its start and not after its last day
to join. Nothing writes "started" or "over": `cohortStatusAt` reads them from the dates at the moment of asking, so no job
can be late and moving the start needs no repair. A payment that began in time and arrives after the start is honoured, like
any late one.

**Moving and cancelling a cohort** (`src/lib/learning/cohort-changes.ts`). Another day of the start is a move: everybody in it
gets a notice with the old and the new date, and an email. A cohort that has started can't be moved. The studio's owner or
admin (`cohorts.cancel`) or staff cancel one that is not over, for good and with a reason that its people read. In one transaction the sale
ends, the planned classes are called off without a notice each, and people are told. After it `requestCohortRefunds` asks for
the money of every buyer who has not completed the course, one request for each seat, and staff approve them on the Refunds page. The sweep repeats that step, so a
crash loses nothing and a seat in dispute is asked for once the bank has decided for us. A request that staff refused is not made again.

| Who has the seat | What happens |
|---|---|
| Paid, and completed the course | They keep the course and the certificate. The refund is theirs to ask for, without an end, and it ends both. If they complete it after our request was made, `leaveToFinished` closes that request instead of sending it, and asks them: at the approval, and again right before Razorpay is asked, also by the sweeper. One that Razorpay has already is only recorded |
| Paid, also with a coupon or a member's discount | What they paid goes back in full. The coupon use is free again once nothing of the order is kept |
| Free, or free after a coupon | They are told, and keep the lessons |
| An unpaid order | Its payment is held for a refund (`holdForRefund`) |
| A college, a company, a credit pool or a membership | They open the self-paced course and never a cohort, so nothing changes |

Until its refund is sent a buyer keeps the lessons. The chat can be read and not written in, as after any cohort, and
certificates and reviews follow the refund as they do for a course.

**Refunds.** A whole item, or half of a started project (`RefundKind` PARTIAL). A partial unique index (`refunds_open_per_order_item_key`) allows one refund per order item in
REQUESTED, APPROVED, PROCESSING or PROCESSED. PROCESSED is in the list on purpose: a refunded item is
never refunded again, also when it was half. A trigger also keeps the live refunds of a payment within what was paid. The
admin decision is a compare-and-swap
`REQUESTED -> PROCESSING`. Then `executeRefund` asks Razorpay whether it already holds a refund
for this id and adopts it if so; otherwise it calls Razorpay with an idempotency key derived from
the refund id. A definite rejection moves it to FAILED (below); a timeout, a 5xx or a 409 "still in
progress" leaves it in PROCESSING. A 409 "different request with the same idempotency key has
already been processed" is a rejection, but only after one more lookup finds no refund to adopt
(`refundFailureVerdict` in `src/lib/payments/razorpay.ts`, `executeRefund`). One idempotent
`finalizeRefund` starts with a compare-and-swap from PROCESSING and, in one transaction, revokes the
access this purchase gave (and no other), revokes a certificate earned only through it, posts the REFUND
reversal, restates the order, issues the credit note and notifies. It
is called from the action, from the `refund.processed` webhook and from the sweeper. If the
refund's amount is neither the item's total nor half of a project, `finalizeRefund` throws instead of
posting it.

**A refund that failed is still owed** (`OWED_REFUND_WHERE`) until `Refund.failureClosedAt`. The student is told
that the money has not gone out, staff that it is owed, and a project waits as for an open request. On the
Refunds page staff try it again (`retryFailedRefund`): a new row, so a new idempotency key, with the same amount,
reason and moment of asking. Or they close it because the student keeps what they bought (`closeFailedRefund`).
A course can also be asked for again, which replaces the failed request. One that failed because the bank had
already paid the customer is closed at once.

**Never paid twice.** Before a refund is sent, the refunds Razorpay lists for the payment, failed ones aside, are
added up and compared with ours. If they are higher and none of it is this refund, nothing is sent and it is marked FAILED for staff. If Razorpay did
send a refund that we had marked FAILED, the `refund.processed` event or the retry finishes it
(`adoptSentRefund`); if a newer refund or a lost dispute took its place, nothing is posted and staff are told.

**Refunds made in the Razorpay dashboard.** On a failed refund staff can enter the id of one
(`settleByProviderRefund`). Razorpay must list it for that payment as processed, and no row of ours may hold it.
"Already paid back" needs exactly the owed amount and finishes our refund with it. One for something else is
recorded in `external_refunds`, which only explains Razorpay's total: it reverses no sale, so a developer still
has to correct the books for it.

**Subscriptions.** Confirmation looks the row up by provider subscription reference, checks the
user, and moves `INCOMPLETE -> ACTIVE` using the period Razorpay reports, once Razorpay says `active`. An
`authenticated` mandate has charged nothing, so it opens nothing. Charge events never
revive a cancelled or expired subscription; the money is still recorded (a CAPTURED `Payment`
plus a SUBSCRIPTION_SALE posting) and an alert asks for a manual refund. A redelivered charge is
absorbed by the unique `(provider, providerPaymentRef)`. Entitlement requires
`currentPeriodEnd > now`.

Razorpay plan ids live in `PlanProviderRef`, one row per plan, provider, mode, interval and
currency (unique on all five). `subscribe` reads the mode from the key id (`rzp_test_` or
`rzp_live_`, `razorpayMode`), and `razorpayPlanFor` looks the row up, asks Razorpay what that plan
charges, and uses it only if that is today's price. Otherwise it creates a new plan and stores its id. A
plan at Razorpay cannot be changed, so earlier subscribers keep the price they agreed to. A test-mode plan
id is never sent to the live API.

**Coupons.** A coupon's scope is its `CouponScopeItem` rows, each of one kind (ITEM_TYPE,
PRODUCT, ORGANIZATION; a CHECK makes exactly the matching column non-null).
`resolveCartPricing` turns them into three filters and `computeCartTotals` (`totals.ts`) applies
a coupon only to lines that pass all of them: item types, products (a course includes the seats of its cohorts), and seller organisations.
`Coupon.organizationId` is the authority for an organisation's own coupon: it fixes the seller
filter, and its scope rows can only narrow, never widen it.

The cart's coupon box calls `previewCoupon` (`src/actions/cart.ts`), which prices the cart with the same
`resolveCartPricing` as checkout and shows the old total, the discount and the new total. It reserves
nothing; checkout checks everything again. If another tab changed the cart meanwhile (`cartFingerprint`), the
page reloads it and asks for the code again. `couponProblem` words a refusal. Only a coupon that covers
something in the cart gets a specific reason (expired, already used, limit reached, minimum not met). An unknown code, one
switched off or not started, and one for another studio or kind of item all get the same sentence, so the
box cannot be used to find codes. Tries are rate limited per student.

Staff stop the platform's coupons and a studio its own, for good, or change the last day and the number of uses
(`src/lib/commerce/coupon-changes.ts`), never the discount or the scope. Checkout asks again under the coupon's lock. An order made before keeps
its coupon, and one that is still unpaid can be paid at its price until it expires.

**One order per click.** A paid checkout locks the buyer's row first, then looks for their unpaid order with the same
lines, total, tax and coupon and returns it. So a double click and two tabs end at one order and one payment. The cart
page also sends a random key for each visit to the pay button (`Order.requestKey`, unique per buyer): the same key returns
the same order, or is refused once that order expired, was paid or no longer matches the cart. If the call to Razorpay
failed or two clicks made it at once, the first stored reference is the only one anybody is shown.

**Seats and coupon uses are held by unpaid orders.** Checkout locks the coupon and each cohort, counts,
and creates the order in one transaction (`src/lib/commerce/reservations.ts`). An order counts against
both for 30 minutes (`Order.expiresAt`), so opening many checkouts multiplies neither, and two people
cannot both take the last seat. Expiry frees the hold without a job; a refunded seat is free at once.
A person has at most one unpaid order open per coupon and per cohort with limited seats. A coupon that cannot be applied stops the checkout instead of
charging the full price.

An order paid after its hold expired is honoured, because the money has arrived, and reported if that
oversells. One person takes one seat however many orders they pay, so that costs at most a seat. A coupon
is different: someone could open discounted checkouts one after another, let each expire and pay them all.
So a late payment whose buyer has already used the coupon as often as they may grants nothing. It is held
(`holdForRefund`): the learner is told, staff are alerted, and a refund of the whole payment waits on the
admin refunds page. It can be approved but not rejected, and reverses no sale, because there was none.

The same happens to a payment for an order in which staff took something off sale before the money arrived
(`offSaleItemWhere` in `src/lib/commerce/reservations.ts`), because an order at the provider cannot be cancelled. The
whole order is returned, also what was still for sale in it. An order that was already
fulfilled before the take-down keeps what it bought. A payment that the buyer made before the take-down, but that the
provider reports to us only after it, is held for a refund too: we cannot tell the two moments apart.

And to a payment for something that the buyer already has. A UPI payment can arrive late, after its buyer changed the cart
and paid a second order for the same course. `owningOrderId` (`src/lib/commerce/ownership.ts`) is the one rule, read under
the buyer's lock by the checkout, which refuses, and by fulfilment, which returns the whole order. A course or seat is had
while a purchase of it is open, a project while a bought run of it is not over. So a new run after a pass, a fail or a refund
is sold as usual, and what a licence, a programme or a membership gives stops nothing. Every other late payment is honoured.

**Payouts, credit pools and licences.** Only an EARNINGS_PAYABLE account of an organisation or mentor is paid out ("What a
seller can be paid", above). The bank reference is required and unique per account, so one transfer cannot be recorded twice.

`redeemFromCreditPool` locks the licence row and compares the current catalogue price with what is left:
**captured payments for the licence, plus an allowance staff set with a reason, less what was spent**.
The contract value the buyer typed is never spendable. It then creates the redemption, grants the course
or starts the project run, and posts the redemption so the seller earns what a retail sale would pay. An
item with no price is refused, as at checkout, and so is one that is not in the public catalogue or that
belongs to the organisation that pays.

A licence activates in one of two ways. Staff confirm what the contract is worth
(`confirmLicenseValue`), and `recordLicensePayment` activates it once the captured payments, with any income tax
deducted from them, reach that value; a part payment does not. Or staff let it start early with a reason
(`activateLicense`), which needs an open proforma whose due date is ahead. The reason is
kept on the licence; the audit log is permanent, so it says only where the words are. Both need an approved organisation. A manual licence payment
requires a reference, so a double submit is rejected by the unique index. A licence that is over and
owes nothing, and an amount above what is left to pay, need staff to confirm that the money arrived. A free trial (`basis` TRIAL) takes none.
When a payment is near its date or late, staff are told by the daily job; nothing stops by itself. Seats enrol into a programme cohort only when they sit on an active PROGRAM licence
for that programme, and within the cohort's capacity, counted under its row lock (`bulkEnrollSeats`). The
programme's items cannot change from the moment staff confirm the licence's value.

**Whose items a contract includes.** For now only the platform's own and the buyer's own. A contract is paid as one sum and
booked as the platform's revenue, so an outside studio would earn nothing from it; the rule for its share is issue #127.
`src/lib/enterprise/contract-items.ts` holds the one switch. It refuses such an item when it is added to a programme, when
a contract or free trial is made, when staff confirm its value and when it becomes active, also by a payment, which is
then not booked. A contract from before the rule opens nothing new of an outside studio, and one for the whole catalogue
opens only what it may include. A free trial follows the same rule: it would give a studio's work away unpaid and
unasked, and the contract after it could not go on with it. A credit pool pays the seller for each item, so it takes any.

**What one seat pays for.** One enrolment in the programme. A seat already in another cohort is refused;
`moveSeatToGroup` moves the enrolment, and its project runs and progress go with it. A licence of N seats
pays for at most N mentored runs of each project, counted under the licence's lock: a withdrawn run counts
if a mentor was on it at the kickoff time, because it cost fees from then on, and one withdrawn earlier
gives its place back. So revoking a seat and giving it back, or passing it on, starts no extra run; the
learner gets the courses, and the person enrolling is told which project was left out. When a learner in
the cohort gets a seat on a renewed licence, the licence that ends last pays from then on and takes over
their access and unfinished runs.

**Mentor fee.** Each completed review pays its mentor a fixed fee, whatever the verdict and whoever paid
for the project, at most as often as the price allows for ([ADR 0019](../decisions/0019-mentor-fee-per-review.md)). `postMentorFee` posts it in the
transaction that completes the review, at the rate copied to the assignment. Assigning a mentor fails
with a message when a rate the project needs is missing: checkpoint and final always, and defense unless
the project is a Sprint without one.

**Who may mentor a run.** `mentorBlocker` refuses the learner, a mentor who is not ACTIVE, a level below
the one the learner paid for, and a mentor at capacity. Capacity counts open assignments on unfinished
runs, under the mentor's row lock, so two assignments cannot both take the last place. A replacement
copies today's rates to a new assignment and leaves the old one, its completed reviews and its fees
alone.

**Final marking.** `finalizeProjectRun` locks the run first. A PASS needs the latest hand-in of every
step a mentor reviews to be approved, or handed in for the final marking, and no review waiting; a FAIL
cancels the reviews still waiting. A verdict that staff allowed after a FAIL supersedes it. Every criterion
needs a score, and the server computes the overall result. The form sends the hand-ins the mentor had on the
page, and a marking made before the latest ones is refused. A submission, a replacement or a refund request arriving at the same moment either came first and counts,
or waits for the lock and is refused.

**Appeal of a FAIL.** A student can ask once, within 14 days (`appealBlocker`). Staff decide on the admin
projects page (`decideAppeal`). Accepting is the same grant as `grantReviewRound`, one more in
`ProjectRun.extraReviews`, so it adds no price, refund or fee rule: the platform pays the new mentor the
usual fee of a final marking and the first one keeps theirs. Staff choose the new mentor in the same step,
and the mentor who gave the FAIL is refused. A member of staff who gave it can accept its appeal, but not
decline it. Work with a reviewed step never handed in cannot be appealed: staff can allow another review
instead. The work is marked as it was handed in; nothing can be added
meanwhile. While an appeal is open, no other extra review can be allowed. A student who moved to another licence can appeal
while that one pays for a mentored run of the project (`reopeningFunding`, also asked when it is accepted).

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
- The Razorpay dashboard must be subscribed to every event in the [runbook](../deployment/01-deployment-runbook.md), `order.paid`, `refund.failed` and `payment.dispute.*` included. The handler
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
