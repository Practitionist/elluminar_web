# ADR 0039: Reviews come only from people who took the course or project, and nobody holds a bad one back

- **Status**: Proposed on 2026-12-27. The points under "Waiting for the owner" and all wording wait for the owner.
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [Tenancy and authorisation](../start-here/03-tenancy-and-authorisation.md), [Legal wording to review](../product/legal-wording-review.md), [0021](0021-project-reviews-and-frozen-runs.md), issue #134

## Context

A visitor sees nothing of what students think. Invented quotes are refused by a test, and rightly so. "Review" already means a mentor's review of a project here (`ProjectReview`), so these tables are named `product_reviews`.

## Decision

**A review needs a proof, and the database checks whose it is.** A person sends no id of an enrollment or a run: the action finds it. The row names the enrollment or the run together with the person and the product, and two foreign keys go through all three ids.

| How the person has it | May review? | What the review says |
|---|---|---|
| Bought, not refunded | Yes | Bought this course (or project) |
| A free course, or a coupon that left nothing to pay | Yes | Took part for free |
| A gift of our staff | Yes | Took part for free |
| A membership, unless its only payment was lost in a dispute | Yes | Took part with a membership |
| A seat, a programme, or credit from a pool of a college or company, also in a free trial | Yes | Took part through an organisation |
| Access that ended by itself: contract, membership, a seat taken back, a free course they left | Yes, if they got far enough before | As above |
| Refunded or lost in a dispute | No new review. One written before stays, can be changed, and says "This person got a refund" | |
| Access that our staff took away | No | |

**Far enough** is a third of the course, by the progress the student sees (`Enrollment.progressBps`, counted by `refreshCourseProgress`), or a completed final marking of the project, passed or not.

**Nobody close to the item.** Not our staff, not anyone who is or was on the studio's team, not who created it, not a mentor of any run of it. `outsiderWhere` asks this when a review is saved and again when reviews are shown. Someone who joins later keeps the review, but from that moment nobody sees it and it does not count; they can only delete it. Leaving the team, or being made a student of the same studio, does not bring it back: the audit log knows the earlier role.

**Published at once, with one exception that cannot see the stars.** `needsALook` takes the text and nothing else, and looks for insults aimed at people, phone numbers, email addresses and invitations to chat apps. A hit waits for staff. Harsh words about the course are not on the list. The list is short on purpose: what it misses is reported.

**Order and average.** Newest first by the day a review was first written, which never changes. The average and the number appear from five shown reviews, on the page and in the course's structured data from the same value.

**Names.** "Asha M." only with a yes to its own notice (`REVIEW_NAME_PUBLIC`), given on the form for each review. A form that was opened before the name was taken away can't bring it back. The stored consent says yes exactly while one of the person's reviews shows the name. "Passed" needs a tick and a passed run, checked again each time it is shown. A failed one is never mentioned: the box does not appear, and the public rules say that its absence means nothing.

**Taking down** needs one of five reasons and what staff had on their screen (compare-and-swap). The writer reads the reason and can write a new text, which waits for staff, also when the writer deleted the review in between. The audit log knows that staff's last decision was to take it down; once they publish one, texts go online at once again. The studio answers once and cannot delete; staff can remove an answer for the same reasons, because it could say who the writer is.

**What is kept.** The text before a change or a deletion stays 90 days, then the daily job deletes it.

**Example.** Asha's college pays for a course. She finishes half of it and gives two stars. The page says "A student, took part through an organisation". The studio answers. A year later she teaches for that studio: her review disappears from the page and from the average.

## Rejected

- **Snapshotting the name.** It would survive a change of mind and an erasure.
- **A list of enrollments in the form.** An id from the browser is one more thing to check.
- **Hiding a review by a job when someone joins a studio.** Every way to become a member would have to remember it. The question at reading time cannot be forgotten.
- **Holding back many alike in a day.** Staff see such a group, of any number of stars, and nothing waits for it.
- **Stars on the cards of the catalogue.** Not asked for, and with few reviews most cards would have none.
- **Structured data on project pages.** They have none today.

## Waiting for the owner

Built as the issue recommends: from a third of the course or the final marking; people from colleges and free students too, with a mark; published at once with the filter; no public review of a mentor. Added by engineering: "Took part with a membership"; former members of a studio are refused too; staff can remove an answer.

## Consequences

- A studio could make a bad review disappear by taking its writer onto the team. That needs the person's own yes to an invitation.
- The filter holds a few harmless texts back, for example one with a date and a time in a row. Staff publish them.
- Whether the standard for online reviews, [IS 19000:2022](https://pib.gov.in/PressReleasePage.aspx?PRID=1877733), is binding is checked before launch (#40). Its text was not read. [The government has spoken about making it binding](https://pib.gov.in/PressReleasePage.aspx?PRID=2020665).
- Erasure (#51) sets `show_name` to false or deletes the review, as the person chooses, and deletes `product_review_versions`.

## Revisit when

The standard becomes binding, other sellers join, or staff read more than a few held reviews a week.
