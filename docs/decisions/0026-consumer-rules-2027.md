# ADR 0026: Consumer rules from 1 January 2027: company details, complaints, prior price and the dark-pattern check

- **Status**: Proposed on 2026-12-27. The owner approved the wording as a draft on 2026-12-27. The other points under "Waiting for the owner" are open, and a lawyer checks everything before the first sale.
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [Commerce and ledger](../start-here/04-commerce-and-ledger.md), [Security](../start-here/06-security.md), [Legal wording to review](../product/legal-wording-review.md), [Dark-pattern self-check](../product/03-dark-pattern-self-check.md), issue #40

## Context

The site showed placeholder contacts, complaints went to an address that does not exist, and a seller could type any "price before the discount". The Consumer Protection (E-Commerce) Rules 2020 already asked for more than that, and their amendment adds to it from 1 January 2027.

## What the law and Razorpay ask for

"Read" means the official text was read. "Reported" means law firms or a search result say so.

| Rule | What it asks | How sure |
|---|---|---|
| [E-Commerce Rules 2020](https://consumeraffairs.gov.in/public/upload/files/E%20commerce%20rules_0_1732704315.pdf), rule 2 | They cover services and digital products, and sellers of their own stock ("inventory" model) as well as marketplaces | Read. That we are "inventory" while only our own content is sold is our reading |
| Rule 4(4) | Name, contact details and designation of the grievance officer on the platform | Read |
| Rule 7(1) | A seller of its own stock gives each complaint a number with which its progress can be followed, and explains cancelling, refunds and payment methods | Read |
| [Amendment 2026, G.S.R. 789(E)](https://consumeraffairs.gov.in/public/upload/files/E%20Commerce%20Amendment%20Rules%202026_1789127949.pdf), in force 1 January 2027; [press release](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2308759&lang=1&reg=3) | Rule 4(2): legal name, address of the head office and all branches, website, and email, landline and mobile numbers of customer care and of the grievance officer | Read |
| Same, rule 4(5) | Acknowledge within 48 hours, give a copy of the complaint as recorded, settle within one month | Read |
| Same, rule 4(7) | Become a partner of the National Consumer Helpline ([form](https://www.consumerhelpline.gov.in/public/index.php/convergencepartnersreq)) | Read. Only the owner can do it |
| Same, rule 4(13) | Beside an announced price reduction, the prior price: "the lowest price of a good or service thirty days prior to the announcement" | Read. The gazette's words are loose; the press release says "during the 30 days preceding the announcement", and we follow that |
| Same, rule 4(14) | The seller's name on the invoice as large as the platform's | Read. We are both, so there is one name |
| Same, rule 4(15) | Follow the dark-pattern guidelines, check once a year, show a certificate | Read. No form of the check or the certificate is given ([Khaitan & Co](https://www.khaitanco.com/sites/default/files/2026-09/Ergo_E-Commerce%20Amendment%20Rules_18%20September%202026.pdf)) |
| [Dark-pattern guidelines 2023](https://consumeraffairs.gov.in/public/upload/files/The%20Guidelines%20for%20Prevention%20and%20Regulation%20of%20Dark%20Patterns%2C%202023_1732707717.pdf) | 13 listed patterns | Read |
| [Companies (Incorporation) Rules, rule 26](http://indiankanoon.org/doc/115214899/) | A company's home page shows its name, registered office, CIN, phone, email and the person for grievances | Read in a legal database |
| [IT Rules 2021 as of February 2026](https://www.meity.gov.in/static/uploads/2026/03/0b576f2071694b52e4cd6bb1b6dfab1e.pdf), rule 3(1)(d) and 3(2) | For content of other people: order of a court or the government 3 hours; intimate or faked pictures and impersonation 2 hours; other removal requests 36 hours; acknowledge in 24 hours; other grievances 7 days | Read. Whether we are an "intermediary" for posts and authors' content is for a lawyer |
| DPDP Act and Rules, [commencement](https://egazette.gov.in/WriteReadData/2025/267647.pdf) | Consent managers since 13 November 2026; notices, rights, security, breach reports and the Board's complaints from 13 May 2027 | Read; the dates are 12 and 18 months after publication. A shorter period was proposed in January 2026 and [not adopted](https://dpdpframwork.in/dpdp-tracker/) (reported) |
| [Consumer Protection Act 2019](https://www.indiacode.nic.in/bitstream/123456789/18964/1/cpa.pdf), section 69 | A person has 2 years to go to a consumer commission | Read |
| [Razorpay website details](https://razorpay.com/docs/payments/dashboard/account-settings/business-website-details) | Links to About us, Contact us, Pricing, Terms, Privacy and Refunds; for cards from abroad also a Shipping policy. Its [checklist](https://razorpay.com/blog/payment-gateway-compliance/) adds legal name, address, phone, and the grievance officer's name, designation, email and phone | Read on 2026-12-27. Its documents disagree: one says policies are no longer needed at sign-up |

Two law firms on the amendment: Khaitan & Co (above) and [Poovayya & Co](https://www.barandbench.com/law-firms/view-point/consumer-protection-e-commerce-amendment-rules-2026-from-consumer-disclosure-to-platform-governance). Both say that new products, personal prices and stacked discounts are not regulated clearly.

## Decision

**Company details are settings.** Twelve columns of `PlatformSettings`, filled in on `/admin/company`, are shown in the footer and on the contact, complaints and legal pages. A missing one reads "not published yet". `livePaymentProblem` (`src/lib/company.ts`) refuses a new live payment while one is missing; checkout and membership both ask it. Test payments work without them. A proforma asks only for what is printed on it, the company's own details and the bank account ([ADR 0025](0025-billing-a-college.md)), and not for the officer: it goes to a college or company, not to a consumer. Both are entered on the same page, and changing the public details does not start the 24-hour hold of the bank account. A payment already started is still taken. Memberships that already run go on renewing while a detail is missing: the person agreed to them when everything was shown, and stopping them would end access that they want. The admin page says so.

**Complaints.** `/complaints` is open to everyone. The person sees a number and the recorded text at once, to print or save, and can read both again with the number and their address. Someone signed in also gets the text by email. `complaintDeadlines` stores both legal limits with the complaint, using the shorter ones of the IT Rules for a takedown. Staff confirm reading, answer and close on `/admin/complaints`, each with an audit row. The daily job reminds them, sends mail that failed and deletes complaints 2 years after they were answered.

**The form cannot be used to send spam.** It is limited per account or IP address. A signed-in person's own address is used. An address nobody has proven gets only the number and a link, never a word of what was typed, at most 3 times a day; 20 such emails and copies go out a day in all. A place is taken under a lock before an email is sent. Beyond the limits the complaint is recorded and its copy is on the screen. Urgent mail to the grievance officer has 20 places of its own. The daily job sends answers first, and leaves an unproven address alone after a day.

**The prior price comes from history.** Database triggers write a `PricePeriod` row when a price changes, or when its course, cohort, project or studio goes on or off sale, so no writer can forget it. Only time when somebody could have bought it counts, so the price of a draft never does. What is struck through is that price, never the one the seller typed. The typed one only says that a reduction is meant. When the item was not on sale for more in the 30 days before, no discount is shown.

**Example.** A course costs Rs 1,000 for months and is reduced to Rs 800; its author types "before: Rs 5,000". Students see Rs 800, Rs 1,000 struck through, and "Lowest price in the 30 days before". Had it cost Rs 800 all along, they would see Rs 800 and no discount.

**Coupons and member discounts.** They apply to the listed price in the cart, where the lowest listed price of the last 30 days is shown for each discounted item. What other people paid with a coupon does not count as a price at which it was offered to all.

## Rejected

- **The company's details in environment variables or in `brand.ts`.** The repository is public, and staff could not correct them.
- **Refusing complaints over a limit.** Someone could then block another person's address from complaining.
- **A captcha.** It would be another vendor. The hidden field and the limits come first.
- **Showing the seller's own "before" price next to the prior price.** Two struck-through prices, one of them unproven, is what the rule is against.
- **Writing the history in `saveListPrice`.** The seed and SQL by hand would not be recorded.

## Waiting for the owner

1. (Answered: the wording in [Legal wording to review](../product/legal-wording-review.md) is approved as a draft.)
2. Keeping answered complaints for 2 years.
3. Striking through the prior price instead of the seller's own.
4. Aiming at the IT Rules' hours for everything, which one person cannot always keep at night.

## Consequences

- Prices that exist when the migration runs have a history from that day on, so a reduction already on show disappears until there is one.
- There is no button to take down a published course, project or post. Until there is one (#48), a developer does it, so the public page gives the legal hours as an aim and not as a promise.
- The end of a cohort's enrolment by date, and a project shown as "coming soon", are not recorded as off sale. Neither can show a struck-through price.
- A price that has rows in `price_periods` cannot be deleted (`RESTRICT`), because the rows are evidence. It can only be switched off. The rows themselves refuse every change and deletion (triggers `price_periods_*`).
- Registering with the helpline, naming the officer and the yearly check are the owner's work; the code only shows them.

## Revisit when

Other sellers are let in (the marketplace rules 5 and 6 then apply: seller details, ranking), or the ministry explains the prior price for coupons.
