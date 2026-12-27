# src/lib/commerce

Money paths. The root `AGENTS.md` applies; the design is in
`docs/start-here/04-commerce-and-ledger.md`. Integration tests in `tests/integration/` prove these
rules; a change here needs one that fails without it.

1. Fulfil only through `fulfillCapturedPayment`, or `fulfillFreeOrder` for an order whose stored total
   is zero and holds no project: it has no payment, ledger entry or invoice. A paid order comes from
   the `Payment` row matched by provider order reference, never from a caller's id, and the paid
   amount must equal `Payment.amountMinor` and `Order.totalMinor`. A capture for an order with something that staff took
   off sale or whose cohort was cancelled (`offSaleItemWhere`), or that the buyer already has (`owningOrderId` in `ownership.ts`, the same rule that the
   checkout refuses by), is held for a refund instead (`holdForRefund`).
2. Every status change is `updateMany({ where: { id, status: EXPECTED } })` and requires
   `count === 1`: orders, order items, refunds, subscriptions.
3. Webhook, browser and sweeper reach the same functions, so each must be safe to run twice.
4. Provider calls go through `getPaymentProvider()` and never run inside `db.$transaction`.
   Email is sent after the commit.
5. Amounts are `BigInt` paise and rates basis points. Rupee input crosses into paise only in
   `amountInputToMinor`.
6. The ledger is double-entry and append-only. Post through `postLedgerTransaction`
   (`ledger.ts`) with lines from a recipe in `ledger-recipes.ts` and the event's natural key from
   `ledgerKeys`; a correction is a new transaction. Balances are sums of entries.
   Each kind must have its own links and no others; a new kind is added to the CHECK `ledger_transactions_links_match_kind` too.
7. Invoices and credit notes come only from `invoices.ts`, which issues nothing when a fact the
   document needs is unknown. Never fill one in with a guess. While `gstRegistered` is false there is
   no tax anywhere: read the rate only through `getPlatformSettings` or `getGstRateBps`, never from the
   table, and show a tax line only when there is tax.
   A credit note is never edited or deleted; `voidCreditNote` marks one whose refund failed.
8. Course access is granted and revoked only through `src/lib/learning/access-grants.ts`
   ([ADR 0018](../../../docs/decisions/0018-access-grants.md)).
9. Cohort seats and coupon uses are counted under a row lock in the transaction that takes one
   (`reservations.ts`). An unpaid order holds both until `Order.expiresAt`.
10. A gateway payment, subscription or event carries its provider `mode` (test or live). Compare it
    with `getPaymentProvider().mode()` before acting on the row.
11. A project is sold only for at least what its mentor reviews can cost
    (`projectNetBlocker` in `project-price-floor.ts`), judged on the net after every discount and
    without GST, both when the price is set and at checkout. The order item keeps the version it
    was judged with (`projectVersionId`), and the run gets that version. A price set by the seller also has to cover a version
    that waits for staff (`versionToPrice`).
12. While a dispute holds (`dispute-hold.ts`) no refund starts on its payment and the seller's share is not
    paid out. Take the payment's lock (`lockPayment`) before asking. A loss is reversed only when it took
    exactly what was left of the payment; everything else goes to staff, never guessed,
    and only `decideDispute` records what they found.
13. A payout is the sum of the entries it lists (`PayoutItem`), and only `nextPayout` over `unpaidEntries` chooses them. Nobody
    types an amount. `PAYABLE` (`payout-lines.ts`) says for each kind when its earnings can be paid. Mentor fees have no
    wait, and no dispute or refund takes them back. A seat in a cohort also waits as `seatWaits` (`payout-eligibility.ts`) says.
14. Read an organisation's commission only through `sellerCommissionBps` (`commission.ts`): the platform's own
    organisation keeps the whole sale, and nothing is booked as owed to it.
15. What a project can be refunded for is decided only by `projectRefund` (`project-refund.ts`), as of the moment
    the student asked and under the run's lock. A half refund reverses its share of the sale through
    `splitSale`; a sale is judged by its own `refundRuleVersion`, so a changed rule is a new version beside the old one
    (`refund-rule.ts`). Read what is still sold through `stillSold`, never from `fulfillmentStatus` alone.
16. A FAILED refund is owed until `failureClosedAt`. Another attempt is a new row made only by `nextAttempt` in
    `refunds.ts`, which keeps the amount, reason and moment of asking. Never set a refund FAILED except through
    `failRefund` or where the same transaction closes it or announces it.
17. A proforma is not an invoice: it comes only from `proformas.ts`, posts nothing and is never counted as a sale. It is final
    once issued; a correction is a new version. Its date is the contract's only due date, so a contract that started before it
    was paid keeps its open proforma until staff give the money up ([ADR 0025](../../../docs/decisions/0025-billing-a-college.md)).
18. What settles a contract is `amountMinor` plus `taxDeductedMinor` of its payments (`settledMinor`). Only `amountMinor` is
    money received; the tax goes to `TAX_DEDUCTED`, never to `GATEWAY_CLEARING`.
19. A contract payment is never booked without its invoice, and never edited or deleted: `reverseContractPayment` takes back one
    recorded by mistake. A licence of basis TRIAL takes no payment and no proforma.
20. A contract or free trial includes only the platform's own and the buyer's own items until a studio's share has a rule
    (issue #127). Ask only `src/lib/enterprise/contract-items.ts`; credit pools are not concerned.
21. A seat in a cohort is a line for the course's product with a `cohortId`. Never read a price, a line or a purchase of a course
    without saying which: `OWN_LIST_PRICE` (`list-price.ts`) or the cohort. What a line is called is `itemTypeOf`.

22. Whether a cohort can be joined is decided only by `cohort-seats.ts`, and its status is shown through `cohortStatusAt`:
    whether it has started or is over is read from its dates and never written. `Cohort.status` is set only by
    `src/lib/learning/cohort-changes.ts`, under the cohort's lock.
23. Until when a course or a seat can be refunded comes only from `courseRefundTerms` (`course-refund.ts`), also for what a page
    says or a notice of a move. The money of a cancelled cohort is asked for only by `requestCohortRefunds`, and staff approve it
    like any other. Never send a refund that its buyer did not ask for once they have completed the course: it ends their certificate (`leaveToFinished`).
24. A request of a person, the buyer or staff for them, is made only by `askForRefund` (`refund-request.ts`). One that staff started
    goes beyond the rules, so approval does not judge it by them, and its note is read by the buyer (`isStartedByStaff`).

## Lock order

A transaction that takes several of these row locks takes them in this order, and rows of one kind
in id order. Skipping some is fine; going back up is a deadlock.

A cohort that is saved, moved or cancelled takes only the cohort's lock; its refunds follow in transactions of their own,
each under its payment's lock.

1. The buyer's user row (`lockBuyer`; checkout and fulfilment, always first), then order, coupon, cohorts, cart (checkout and fulfilment).
   A new order line then takes a key-share lock on its product and price.
2. Licence, then program group, program enrolment and seat (`src/lib/enterprise/fanout.ts`).
3. Mentor, then project run, then its reviews, assignments and calls (`src/lib/learning/project-runs.ts`).
4. Refund or dispute: payment, then dispute, project run, ledger account, order, invoice series.
5. Product, then memberships, project version and prices (`lockProduct` in `src/lib/product.ts`): whoever edits, prices or approves a
   course or a project. It is the lock of the course or project too. The price history locks the prices when the
   transaction ends.
6. Course enrolment (`grantCourseAccess`), then ledger account, then invoice series.
7. Payout: ledger account, then payout.
