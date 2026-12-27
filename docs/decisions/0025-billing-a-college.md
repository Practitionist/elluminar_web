# ADR 0025: How a college or company is billed: a proforma, the payment, then the invoice; and free trials

- **Status**: Accepted on 2026-12-27 by the owner (the rules). The details under "Decided by engineering" wait for the owner, and the questions at the end for an accountant.
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [0016](0016-double-entry-ledger.md), [0024](0024-due-dates.md), [Commerce and ledger](../start-here/04-commerce-and-ledger.md), issue #24

## Context

A college needs a paper before it can approve a payment, and we could only make one by recording the payment. It could start before paying only through a "pilot" switch that knew no amount and no date, so nobody was told when the money was late.

## Decision

**The owner's rules.**

1. First a numbered proforma: a formal request for payment. When staff record the payment, the invoice is issued by itself, as before.
2. Access starts when the contract is paid. Staff can let one start earlier, with a date by which it must be paid, and are reminded when that is late.
3. We are not registered for GST: no tax, no tax number, plain invoices.
4. Staff can give a college a free trial, with a limit on students and an end date each time. Nothing is billed. We pay the mentors of its projects.

**A proforma is not an invoice.** It is a table of its own (`proformas`), numbered `PRO-2627-000001` beside `INV-` and `CN-`. It says "Proforma invoice", "Not a tax invoice. This is not a receipt." It posts nothing to the ledger and does not count as turnover.

**It is final once issued.** An accountant expects a numbered paper never to change, whether or not it was sent, so there is no draft and a trigger refuses edits. A correction is a new version with a new number that replaces the old one; the old one stays readable and says "Do not pay this one". Before the contract starts, staff can also withdraw it. At most one is open per contract.

**It copies everything it shows**: our details, our bank account, the buyer's legal name, address and purchase-order number, what is bought, the amount and the date. The amount is always what is left to pay of the value staff confirmed. That value cannot change while a proforma for it is open.

**It stays true after money arrives.** The document never changes, but above it the page says what is left to pay today, or "Paid in full", and then no longer shows the bank account. A suspended college can still open it.

**Our bank account is guarded.** One stolen staff account could otherwise change it, send colleges a false account and change it back. So when it is entered or changed, every member of staff is emailed at once with the last four digits of both accounts, the audit log keeps the same, and no proforma is issued or emailed for 24 hours. A proforma that shows another account than today's can never be emailed, and its page hides the account and says to ask us; after the 24 hours staff replace it with a new version. There is one member of staff today, so a second person cannot be asked to approve; add that when there are two.

**No payment without its invoice.** If the invoice cannot be issued, the payment is not booked and staff read why.

**A payment recorded by mistake is taken back**, never deleted (`reverseContractPayment`): opposite ledger entries, a credit note, the reason on the payment and an audit row. Its bank reference can be used again. The contract waits for its payment again if nobody had started; if somebody had, students keep going and the money is owed as after an early start. No money moves, so this is not a refund.

**Nothing is guessed.** Without our company details, our bank account, the buyer's legal name and address, or a confirmed value it cannot be issued, and the page lists what is missing.

**One due date.** The date of the open proforma is the date the contract must be paid by. Letting students start early needs an open proforma whose date is still ahead. A later date is a new version. After an early start the proforma can only be replaced, so the date cannot disappear.

### Where a contract stands

`LicenseStatus` still decides access alone. The words on the screens (`contractState`) come from it, the money and the date:

| Shown | Status | Money and date | Can students be added or start? |
|---|---|---|---|
| Value not agreed yet | DRAFT | No confirmed value | No |
| Waiting for payment | DRAFT | Not paid in full; "overdue" once the date has passed | No |
| Active | ACTIVE | Paid in full | Yes |
| Active, payment due | ACTIVE, with the reason for starting early | Not paid in full, date ahead | Yes |
| Active, overdue | the same | Date passed | Yes |
| Ended | EXPIRED | "overdue" is added if it started early and is not paid | No |
| Cancelled | CANCELLED | "overdue" or the due date is added if it started early and is not paid | No |
| Free trial until a date | ACTIVE, basis TRIAL | No money at all | Yes, up to its limit |

A roster import, a seat transfer, taking up a seat, enrolling in a group, the project fan-out, catalogue access and the credit pool each check for ACTIVE themselves.

### What if the money is not as expected

| Case | What happens |
|---|---|
| It comes in parts | Each part is recorded and has its own invoice. The contract starts when the parts reach the value. A new version of the proforma asks for the rest |
| Less arrives because the college deducted income tax (TDS) | Staff enter both amounts. The invoice is for the sum, because that is what was sold, and the sum settles the contract. The deducted part is never booked as cash: it has its own account, `TAX_DEDUCTED` |
| The deduction is known only later | It is recorded alone, with zero received |
| More arrives than is left to pay, or money for a contract that is over and owes nothing | Refused until staff tick that it really arrived, which catches typing errors |
| It comes from a suspended college | Recorded and invoiced. Nothing starts until the college is approved again; a contract that is paid in full then starts by itself |
| It comes after the due date | Recorded as always. No interest or fee |
| It comes after an early-started contract ended or was cancelled | Recorded and invoiced, because it was owed. The contract does not come back |
| We are registered for GST and the buyer's state is missing | Refused with the reason, so the payment is not recorded without an invoice |

### When an early start is never paid

Nothing happens by itself. Staff get one notice in the app: weekly from 7 days before a date, daily for 30 days once one has passed and weekly after that, for all contracts together. The college gets a reminder only when staff press the button. Staff then choose:

- **Cancel the contract.** Students lose the courses it paid for, and their unfinished projects are withdrawn, and each student with one reads "Your project has been withdrawn. Your organisation's licence no longer covers it." Finished projects and certificates stay. Students are not told that their college did not pay. What is left to pay is still owed: the proforma stays open and staff keep hearing of it, until they withdraw the proforma to give the money up. An unpaid contract that has no open proforma, as after a payment was taken back, is in the notice too. The college cannot cancel such a contract itself.
- **Suspend the college.** Its portal closes and nobody new starts. It can still read its proforma and pay. Students who have started keep going and see nothing.

**Example.** Riverside College buys 25 places. Staff confirm the value and issue PRO-2627-000001, due on 31 January. The college asks for its order number on it, so the owner enters it and staff issue PRO-2627-000002; the first now says that it was replaced. Term starts on 5 January, so staff let the students start, with the reason. On 24 January staff are told that a payment is due, and on 1 February that it is late. They send a reminder. On 6 February the college transfers the money less income tax. Staff enter both amounts, INV-2627-000041 is issued for the sum, and the contract reads "active".

### Free trials

A trial is a licence with `basis` TRIAL. The database refuses a value, an early-start reason or a purchase order on it, and it cannot be a credit pool. So no proforma, payment, invoice or ledger entry can come of it. It has its own list and its own figure.

- **Limits.** `PlatformSettings.trialMaxStudents` and `trialMaxDays` (30 students and 60 days to begin with) stop typing errors. Staff change them under Company details. One trial runs per organisation at a time.
- **Mentored projects** cost us the usual review fees, at most one project of each kind per seat.
- **Before the end** students and the college's administrators are told in the app, within 7 days of it and again the day before.
- **At the end** the rule for every ended licence applies: courses close, unfinished projects are withdrawn, finished ones and certificates stay.
- **A sale is a new contract.** The trial's page has a button that seats everyone on it. They keep their group and their unfinished projects, because the licence that ends last pays from then on. Someone who already has another group on the contract is left there and named to staff. Courses the contract does not include are shown before the move. It must be pressed before the trial ends.

## Decided by engineering, waiting for the owner

1. **Early start needs a proforma.** For something free, staff make a free trial.
2. **The college's owner and staff edit the billing details**; its admins read them.
3. **The email holds no bank details**, only a link to the proforma, which its owner or an admin opens after signing in. It says that we never send new bank details by email, because that is how invoices are most often forged. A billing contact without an account needs the PDF from a colleague.
4. **The 24-hour wait also follows the first time the account is entered.** So enter it a day before the first proforma is needed.
5. **An email can be repeated a day later at the earliest**, or at once after the address was corrected. Resend drops a repeat within 24 hours, so an earlier second click would seem to send and would not.
6. **Contracts that wait for payment are in the staff notice too** once their date is near or past.

## How others do it

- India: guides for businesses agree that a proforma is no tax invoice, should say so, creates no tax and is numbered apart from invoices ([Busy](https://busy.in/gst/proforma-invoice-under-gst-what-it-is-and-how-it-works/), [HisabKitab](https://hisabkitab.co/blog/proforma-invoice-vs-tax-invoice), [StartupTalky](https://startuptalky.com/proforma-invoice-gst-india/)). TDS on professional services moved to section 393 of the Income-tax Act, 2025, and is said to be taken from the amount before GST ([Saral](https://saral.pro/blogs/tds-section-194j/), [Terra Insight](https://www.terra-insight.com/insights/tds-on-gst-component-india/)).
- Abroad: Stripe advises the same heading and a note that it is not a tax document ([Germany](https://stripe.com/resources/more/pro-forma-invoices-germany), [Spain](https://stripe.com/en-ee/resources/more/pro-forma-invoices-and-quotes-in-spain)).
- Software: Resend keeps an idempotency key for 24 hours ([docs](https://resend.com/docs/dashboard/emails/idempotency-keys)); the outbox relies on it too.

The first two groups were read as search summaries, not in full, and most are written by vendors. They do not replace the accountant.

## Rejected

- **A real invoice before the payment**, which `issueInvoice` could do. An unpaid invoice may count as a sale and can only be undone with a credit note.
- **A third kind of `Invoice`.** Every reader of invoices would have to remember to leave it out.
- **New licence statuses.** Every access check reads ACTIVE; "overdue" is a matter of money, and a missed check would lock students out.
- **A due date on the contract as well.** Two dates can disagree with the paper the college holds.
- **Turning a trial into a paid contract.** What was free and what was bought would be one row, and no figure could tell them apart.
- **Stopping access by itself when a payment is late.** Students would pay for their college's delay. A person decides.
- **Booking only what reached the bank.** Income and the invoice would be too low by the tax.

## Questions for the accountant

1. Are the wording and the fields of the proforma right, and may its number restart each April?
2. One invoice per payment, or one for the whole contract? If staff let a college start before it pays, must an invoice be issued at the start, or by a certain day?
3. Is the invoice for the full value when TDS is deducted? Which section and rate apply to us, and what should we ask colleges for (certificate, PAN on our documents)?
4. How is `TAX_DEDUCTED` closed: when the credit shows in our tax statement, or at the end of the year? What if a college deducts and never pays it in?
5. Does TDS count towards the GST registration limit, as we assume?
6. When we register for GST with contracts running: what happens to proformas and payments from before?
7. What do we issue when more is paid than was agreed, or when money comes for a cancelled contract?
8. Is a credit note the right paper for an invoice whose payment never happened?
9. Must anything be recorded for free trials, whose mentors we pay?

## Consequences

- `TAX_DEDUCTED` only grows until the accountant answers question 4; nothing posts against it.
- After our bank account changed, every open proforma needs a new version before it can be paid.
- A refund of a contract payment is still not possible in the app: taking a payment back is for money that never came.
- A trial cannot be made longer. Staff end it and make another, or agree the contract.

## Revisit when

Colleges often ask to pay in agreed instalments with separate dates, or a billing contact without an account becomes the rule: then the email needs the PDF.
