# ADR 0021: A project includes a number of mentor reviews, and a run keeps the project it started with

- **Status**: Accepted on 2026-12-26 by the owner (reviews and revenue); the freezing design is engineering's. Changes the limit per step that followed [0019](0019-mentor-fee-per-review.md). How a run keeps its project, and what an edit does, are replaced by [0027](0027-project-versions.md) since 2026-12-27; the number of reviews and the platform's revenue stay.
- **Date**: 2026-12-26
- **Author**: Platform engineering
- **Related**: [Commerce and ledger](../start-here/04-commerce-and-ledger.md), [Data model](../start-here/02-data-model.md), [0016](0016-double-entry-ledger.md), [0019](0019-mentor-fee-per-review.md)

## Context

Every hand-in of every step opened a review that the platform pays for, two per step, so a four-step project could cost nine. Authors could not change the steps or the marking guide. An edit would have changed them under students who had already started. Sales of the platform's own projects were booked as money owed to a seller.

## Decision

**One number of reviews per project** (`ProjectVersion.includedReviews`), 2 by default, at most 10.

- The last one is always kept for the final marking. The others are for the steps that a mentor reviews (`isReviewCheckpoint`).
- Every reviewed step is sure of its first review. A second look at a step only takes a spare one. So at most `includedReviews - 1` steps can be reviewed steps, and a project with more cannot be sent for approval.
- When a step has no review left, the student hands in the fixed work without one, and the mentor judges it in the final marking.
- All other steps are self-checks: the student ticks them off, with no review, no fee and no wait, also while the mentor reviews another step.
- Staff can allow one more review at a time (`ProjectRun.extraReviews`), for a step or after a failed final marking. After a FAIL the run opens again, the student gets at least 14 more days, the reviewed steps have to be handed in again, and the new verdict supersedes the failed one. The mentor needs a free place for it, as for an assignment; if they are full, staff open the run for another mentor.
- A FAIL waits until every step a mentor reviews is done or the due date has passed, so the final marking comes after the fix. Neither a PASS nor a FAIL ever waits for a self-check (the owner's decision of 27 December 2026; before, a FAIL did).

`reviewPlan` (`src/lib/learning/review-rounds.ts`) is the only place that counts. Every review is opened under the run's row lock. A defense is separate: it has its own fee and place in the lowest price.

**Example.** A project includes 3 reviews and has two reviewed steps, A and B, and a self-check. Review 1 of A asks for changes. The student hands A in again: the review that is left for steps is owed to B, so A waits for the final marking. B gets review 2. The final marking is review 3.

**A run keeps what it started with** (replaced by [0027](0027-project-versions.md)). Steps and marking guides are versioned rows. Saving writes a new set and never changes an old one; `Project.stepsVersion` and `Project.rubricId` name the current set. A run copies those two, the number of reviews and the brief when it is created, and a trigger refuses to change them. A purchase copies all four at checkout, on the order item, because the author can edit the project before the money arrives.

**An edit needs approval again** (replaced by [0027](0027-project-versions.md): the approved version now stays on sale). Saving the steps, the guide or the number of reviews takes a project back to DRAFT, off sale. Only DRAFT to IN_REVIEW to PUBLISHED puts it back. Staff approve exactly what their page showed: a change made after they opened it refuses the decision. Only a PUBLISHED project starts new runs: a programme leaves any other out and says so, and enrolling the same students again adds it later. An order already paid keeps the approved project it was sold.

**The platform's own organization is marked** (`Organization.isPlatform`, at most one). `sellerCommissionBps` gives it all of the taxable amount, so its sales are platform revenue. Refunds and lost disputes reverse the same snapshot.

## Rejected

- **Spending reviews first come, first served.** Two rounds on step A would leave step B without the review its author promised.
- **Copying steps and criteria to each run.** Submissions and scores already point at step and criterion rows with foreign keys that forbid deleting them, so every copy would need a second set of keys.
- **Editing in place until someone starts.** Two rules instead of one, and a race between a save and a checkout. Unused old versions cost a few rows.
- **A null seller for the platform's sales.** The item would lose its organization in coupons and reports.
- **A commission of 100 percent as data only.** One wrong setting would again book revenue as a debt.

## Consequences

- Raising the number of reviews can put a saved price below the lowest price. The author is told, and the project cannot be sent for approval or bought until the price is raised.
- A programme licence whose value staff confirmed earlier is not priced again when an included project later includes more reviews. Before they approve the change, staff see the rise and those licences.
- Steps have no weights: the marking guide decides the mark. The unused `Milestone.weightBps` was removed on 27 December 2026.

## Revisit when

Students often use up their reviews on one step, or authors need to edit a project without taking it off sale.
