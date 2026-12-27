# ADR 0019: Mentors are paid a fixed fee per completed review, by the platform

- **Status**: Accepted on 2026-12-26 by the owner. Landed with the data-model hardening. Changes the mentor-fee posting of [0016](0016-double-entry-ledger.md).
- **Date**: 2026-12-26
- **Author**: Platform engineering
- **Related**: [Commerce and ledger](../start-here/04-commerce-and-ledger.md), [Data model](../start-here/02-data-model.md), [0016](0016-double-entry-ledger.md)

## Context

A mentor earned a percentage of the sale, once, when a project passed. That had three faults:

- Failing someone paid nothing, so the person who decides whether work is good enough was paid only for saying yes. The credential is the product, and this priced its honesty.
- A run bought through a licence or a programme had no sale to take a percentage of, so the mentor was not paid at all.
- Checkpoint reviews, which are most of the work, paid nothing.

## Decision

- **One fixed fee for each completed review**, whatever its decision. The kinds are checkpoint, final and defense.
- **Rates are `MentorFeeRate` rows** per tier and review kind, in paise. The seed reads them from the environment: value kept in Notion (Elluminar / Business Model & Pricing).
- **The rate is copied to `MentorAssignment` when the mentor is assigned.** A later change applies to later assignments, so the mentor is paid what was agreed.
- **The platform pays.** The posting debits `PLATFORM_REVENUE` and credits the mentor's `EARNINGS_PAYABLE`. The seller's earnings are never touched, and no order is needed.
- **The fee belongs to the review.** `LedgerTransaction.projectReviewId` is required for `MENTOR_FEE` and unique, and the posting is in the transaction that completes the review.
- **A missing rate stops the assignment** with a message naming it. Only the fees a project can use are required: a Sprint has no live defense, so it needs no defense fee.

**Worked example (invented figures).** A Capstone pays Rs 100 per checkpoint, Rs 200 for the final review and Rs 300 for the defense. Arjun reviews two checkpoints, asking for changes on the first, holds the defense and then fails the project. He earns 100 + 100 + 300 + 200 = Rs 700, the same as if it had passed.

## Rejected

- **A share of the sale, on PASS only.** The faults above.
- **A share of the sale on every verdict.** Still nothing for licensed runs, and a discount would cut a mentor's pay.
- **Charging the seller.** A seller cannot predict how many rounds a learner needs, and a licence has no seller to charge.
- **An hourly rate.** Needs time tracking that can be trusted. `minutesSpent` is recorded so the fixed fee can be checked against it.

## Consequences

- Each review costs the platform money before any margin, so many resubmissions on one project are visible as cost. The number of reviews included in a project is limited ([0021](0021-project-reviews-and-frozen-runs.md)), and a project is not sold below what they can cost ([Commerce and ledger](../start-here/04-commerce-and-ledger.md)).
- Since 2026-12-27 a defense can be repeated once, and the lowest price covers two ([0040](0040-calls-and-defence.md)).
- `mentorAttributableBps`, `defaultMentorPayoutBps` and the per-mentor and per-assignment payout shares are gone.
- A refund never claws a fee back. Since 2026-12-26 a project can also be refunded after its kickoff, once it has gone 7 days without a mentor; fees earned before that stay paid, at the platform's cost ([Commerce and ledger](../start-here/04-commerce-and-ledger.md)).

## Revisit when

Recorded minutes show that a fee is far from the work it pays for, mentors need different rates by seniority, or resubmissions cost more than a project earns.
