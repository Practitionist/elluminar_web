---
title: Dark-pattern self-check
type: reference
status: live
last-reviewed: 2026-12-27
---

# Dark-pattern self-check

The 13 patterns of the [Guidelines for Prevention and Regulation of Dark Patterns, 2023](https://consumeraffairs.gov.in/public/upload/files/The%20Guidelines%20for%20Prevention%20and%20Regulation%20of%20Dark%20Patterns%2C%202023_1732707717.pdf),
what our screens do, and where to look. From 1 January 2027 every online seller does this once a year
and shows the result ([ADR 0026](../decisions/0026-consumer-rules-2027.md)).

**This is a check of the code, made on 2026-12-27. Nobody has clicked through the running site with
this list yet.** Do that, then record it on `/admin/company`. The contact page shows it for a year.

| # | Pattern | What our screens do | Evidence | Result |
|---|---|---|---|---|
| 1 | False urgency | No timers and no "others are looking". "Seats left" is the cohort's capacity less the people with a seat. Memberships marked "Recommended" are our own advice, not a claim of popularity | `src/app/(marketing)/courses/[tenantSlug]/[courseSlug]/page.tsx`, `src/app/(marketing)/pricing/pricing-plans.tsx` | Passes |
| 2 | Basket sneaking | Only the "Add to cart" button puts something in the cart. No donation, insurance or extra | `src/actions/cart.ts` | Passes |
| 3 | Confirm shaming | Questions before cancelling, refunding or declining say what happens, and nothing about the person | `src/app/(learn)/billing/cancel-subscription-button.tsx`, `src/app/(auth)/accept-invitation/[id]/answer-buttons.tsx` | Passes |
| 4 | Forced action | Buying asks for nothing unrelated. A phone number is optional. The age question and the terms are needed for an account, and neither is ticked beforehand | `src/components/auth/age-and-terms-fields.tsx`, `src/app/(marketing)/cart/checkout-button.tsx` | Passes |
| 5 | Subscription trap | One button and one question cancel a membership. The free tier asks for no card | `src/app/(learn)/billing/page.tsx`, `src/actions/subscribe.ts` | Passes |
| 6 | Interface interference | The cookie banner had a bright "Accept all" beside a pale "Essential only". Both now look the same | `src/components/cookie-consent.tsx` | **Failed, fixed** |
| 7 | Bait and switch | What is not on sale says so and has no button. The cart prices again, names what is no longer available, and checkout refuses until it is removed | `src/lib/commerce/pricing.ts`, `src/lib/commerce/project-availability.ts` | Passes |
| 8 | Drip pricing | The price shown includes tax and is the price paid. No fee is added at checkout | `src/lib/commerce/totals.ts` | Passes |
| 9 | Disguised advertisement | No advertisements and no paid places. Lists are ordered by the number of students, then by date. A discount could be measured against any price the seller typed; it is now the lowest price of the 30 days before | `src/lib/catalog.ts`, `src/lib/commerce/price-history.ts` | **Failed, fixed** |
| 10 | Nagging | The cookie answer is kept for 180 days. An invitation has at most two reminders and a link that stops them. Other reminders by email can be switched off in the account or from the email itself, without signing in; only the one that a project is late always arrives. No marketing email | `src/lib/cookie-consent.ts`, `src/lib/enterprise/waiting-invitations.ts`, `src/lib/notices/kinds.ts` | Passes |
| 11 | Trick question | Choices are plain yes or no, without double negatives. The banner said "analytics cookies", which do not exist; it now says what is recorded | `src/components/cookie-consent.tsx`, `src/lib/consent/notices.ts` | **Failed, fixed** |
| 12 | SaaS billing | The pricing page did not say that a plan renews by itself, and Billing said "renews" for one already cancelled. Both now say what happens | `src/app/(marketing)/pricing/page.tsx`, `src/app/(learn)/billing/page.tsx` | **Failed, fixed** |
| 13 | Rogue malware | No pop-ups and no downloads offered. Uploaded files other than PDFs and common images are sent as downloads | `src/lib/storage.ts` | Passes |

## Still open

- **Notice before a renewal.** We send none. Whether the bank's or Razorpay's own message before a
  debit is enough was not checked. Memberships are not on sale; decide before they are.
- **A cohort that is cancelled or moved.** Built: cancelled, every buyer gets the money back without asking; moved, they can ask
  until the new start. The refund policy still says that they have to write to us. Its new wording waits for the owner
  in `docs/product/legal-wording-review.md`.

## How to do it each year

1. Open the site on a phone and on a computer, signed out and signed in as a student.
2. Go through sign-up, the cart, a coupon, checkout, a membership and its cancelling, a refund
   request, an invitation and the cookie banner, with the 13 rows beside you.
3. Fix what fails, update this table and its date, and keep the screenshots in Notion (Elluminar /
   Legal, Tax & Compliance).
4. Record it on `/admin/company`.
