# ADR 0027: A project has versions, and an approved one never changes

- **Status**: Accepted on 2026-12-27 by the owner (a table for versions). The details under "Decided by engineering" wait for the owner. Replaces how a run keeps its project, and what an edit does, in [0021](0021-project-reviews-and-frozen-runs.md).
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [0019](0019-mentor-fee-per-review.md), [0021](0021-project-reviews-and-frozen-runs.md), [Data model](../start-here/02-data-model.md), issue #113

## Context

A student keeps the project as they bought it. Until now that was four values (steps version, marking guide, number of reviews, brief) copied to the project, the order item and the run. The steps version pointed at nothing, a hand-in was tied to the project and not to what the student bought, and a CHECK, a trigger and a fallback rule kept the copies together. Because a project had only one current set, every edit took it off sale.

## Decision

**`ProjectVersion` is what a buyer gets**: number, brief, marking guide, included reviews and steps. The order item and the run point at it.

**Approved means final.** `approvedAt` freezes a version. The database refuses every later change to it, its steps and its guide, and refuses to sell or start a version without it.

**One open version at a time, the newest.** Saving a change to an approved version starts the next one from its content. The approved one stays on sale until staff approve the new one. `submittedAt` says that it waits for staff; an edit or a refusal clears it.

**Staff approve what they read.** The decision names the version and when it was last changed, and the same for the project's own fields. Approving publishes, and is refused while an active price does not cover the reviews. The page lists what changed since the last approved version. It also names, as before, the priced licences that a higher number of reviews makes more expensive.

**A buyer gets the version on sale when they check out**, also when a newer one is published before the money arrives. Programmes, licences and credit pools start runs with the version on sale.

**Work belongs to the run's version.** `StepSubmission.projectVersionId` is in the foreign keys to both the run and the step.

### What is not in a version

| Field | Why it stays on the project |
|---|---|
| Title, summary, tech stack, author | They describe the project in the catalogue. An order item and a credential keep their own copy of the title. They change at once, without approval, as before |
| Tier, live defense | They decide mentor fees and the lowest price, and are set once: no action changes them. If one ever does, they have to move |
| Duration, mentor minutes, full refund until kickoff | Also set once |
| Price, visibility, status | How it is sold, not what is sold |

**Example.** Asha's project is on sale as version 1. She adds a step and saves: version 2 is a draft. Meera buys version 1. Asha sends version 2 and staff approve it. Ravi buys version 2. Meera finishes with the steps of version 1.

## Decided by engineering, waiting for the owner

1. **The brief now needs approval.** Until now it changed at once, although it is most of what a buyer reads.
2. **A price has to cover a version that waits for staff too.** Both are sold at the same price, so an author who adds reviews raises the price first, and buyers of the old version pay it for as long as staff take.
3. **A project that staff took off sale is sent again as its next version**, also when nothing was changed.

## Rejected

- **Copies on each run.** Hand-ins and scores already point at step and criterion rows.
- **A status column on the version.** The two dates say it, and a status could disagree with them.
- **The title and summary in the version.** Every correction of a word in the catalogue would wait for staff.
- **A price per version.** No price changes with this decision.

## Consequences

- `Project.status` says only whether the project is on sale. What waits for staff is a version.
- Saving a guide writes a new `Rubric`, because an approved version can share the old one. Unused ones cost a few rows.
- An approved version with a mistake can only be replaced. Those who bought it keep the mistake.
- The conversion of existing rows forgets an approval that nobody bought and whose project was edited since: only its number of reviews was kept. The next version of such a project shows no comparison and no licence warning. Only demo rows can be like this.
- An unpaid order of an older version is released when its buyer checks out again, so it does not hold their coupon or seat. It becomes EXPIRED and not CANCELLED: money that still arrives is honoured or returned like any late payment. An order the buyer has started to pay is left alone until its 30 minutes end.
- An unpublished draft cannot be thrown away, only changed.

## Revisit when

An author needs two drafts at once, a fault in an approved version has to be corrected for students who have it, or each version needs its own price.
