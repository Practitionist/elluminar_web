# ADR 0023: What a stopped project gives back, and what a missed kickoff does

- **Status**: Accepted on 2026-12-26 by the owner (the refund rule and the missed-kickoff rule). The details under "Decided by engineering" wait for the owner. A lawyer checks the refund policy page before live payments.
- **Date**: 2026-12-26
- **Author**: Platform engineering
- **Related**: [Commerce and ledger](../start-here/04-commerce-and-ledger.md), [0016](0016-double-entry-ledger.md), [0019](0019-mentor-fee-per-review.md), [0021](0021-project-reviews-and-frozen-runs.md), issue #32

## Context

A project could be refunded in full until its kickoff time and after that only when the mentor was lost. A student who had to stop a day later got nothing, and one whose mentor never came to the kickoff had lost the refund. The kickoff report was a record that changed nothing.

## Decision

**The owner's rule.**

| When the student asks | They get back |
|---|---|
| Before the project starts, at the kickoff time | Everything |
| After the start, before the mentor has given a first review | Half |
| After the first review | Nothing, unless we fail to deliver |
| The mentor missed the kickoff, until a new one is HELD | Everything |
| The student missed the kickoff | As it was; they get one free new call |
| No mentor for 7 days | Everything, until a new one is assigned |

`projectRefund` (`src/lib/commerce/project-refund.ts`) is the only place that decides. The student's pages, `requestRefund` and `decideRefund` all ask it. Courses keep their own rule. Mentor fees already earned are never taken back.

**What counts is the moment the student asked.** The request stores the amount and its reason, and approval works the rule out again for that moment, under the run's lock. If the result is another amount, approval is refused. While a request is open nothing that could change it happens: no work is handed in or reviewed, no mentor is assigned, no kickoff is moved or reported.

**A first review** is a completed review by a mentor: of a step, the final marking or a defense, whatever it decided. A self-check opens no review.

**Half** is half of what was paid for the item after its discounts, in whole paise. An odd paisa goes to the student. The ledger reverses the same share of every account the sale touched (`splitSale`): tax and the seller's earnings of the returned part round down and the platform bears the odd paisa, so the two parts always add up to the sale. The credit note shows the returned part. The order is PARTIALLY_REFUNDED. The project ends as after a full refund, and the kept half is never refunded: a processed refund of an item is its last. If the bank later takes the kept half in a dispute, that half is reversed too.

**Example (invented figures).** Asha pays Rs 1,180 for a project after a coupon: Rs 180 GST, Rs 111.10 platform, Rs 888.90 author. She stops three days after the kickoff, before any review. She gets Rs 590 back. The books return Rs 90, Rs 55.55 and Rs 444.45, and the author keeps Rs 444.45.

**A new kickoff.** The mentor or staff set it with the same action as any other (`rescheduleKickoff`), or staff give it with a new mentor (`replaceMentor`). The time that was missed is kept on the run.

- *After the mentor's absence* (`mentorMissedKickoffAt`) the project counts as not started. The full refund is open and work and reviews are closed until a kickoff is reported HELD. A new time alone closes nothing, and a second absence leaves everything open. Each new time moves the due date by the days since the last one.
- *After the student's absence* (`studentMissedKickoffAt`) the project stays started: refund, due date and work go on as they were. The free call can be given once. Moving it before its time does not use up another.

## Decided by engineering, waiting for the owner

1. **Work waits while a kickoff is owed.** Otherwise a mentor could be paid for a review of a project that is then refunded in full. This is the rule before a first kickoff too.
2. **A report waits while a refund is open.** If staff find that the mentor was absent after the student asked for half, they reject the request, record it, and the student asks again for everything. The page tells students to contact support first.
3. **A mentor's absence reopens the full refund also when it is recorded after a first review**, but then only staff can record it. A mentor who has given a review cannot report their own absence, because that would open the full refund on work already paid for.
4. **If the mentor says HELD and the student disagrees**, the student writes to support and staff correct the report. Staff can also correct a wrong absence of either after the new call was set and before its time, unless more than one is on record.
5. **If a student misses the call that replaces one the mentor missed**, the full refund stays open and they get their free call. If they miss that too, only staff can set another, because the project cannot go on without one.
6. **A refund that fails is still owed as it was asked for.** The project waits, the student is told, and staff try again with the same amount, or close it when the student agrees to keep the project. So a half never becomes a full refund because the bank failed, nor a full one a half.
7. **A kickoff whose time came while a refund was open** never took place. If the refund is not paid and no review was given since, staff can set a new time, and the project then starts at that time.
8. **The author gives back half of their share**, in the same proportion as the sale.

## Projects nobody bought

A run from a college licence, a programme seat or a staff grant has no refund: the student paid nothing. A missed kickoff stops the work and moves the due date for them too. Staff can still withdraw such a run after 7 days without a mentor (`withdrawInstance`).

## Rejected

- **A refund state stored on the run.** It would have to be kept right by every writer. The rule reads facts that are there anyway.
- **Moving `mentorKickoffAt` for a student's free call without keeping the old one.** The rule would read the new time as a start that is still ahead and open the full refund.
- **Raising an open request when a new fact appears.** Staff would approve another amount than the one the student confirmed.
- **Half as a second kind of order item, or a new sale of the other half.** The sale's snapshot is final, and one reversal of a share says what happened.

## Consequences

- A mentor who forgets to report HELD keeps the refund open and the work closed. The projects page for staff marks such a run.
- After a refund that fails at the bank the run comes back without a mentor and waits. If staff close the refund, the 7 days without a mentor count from then.

## Revisit when

Many projects stop between the kickoff and the first review, or many kickoffs are reported as missed.
