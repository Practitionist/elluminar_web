# ADR 0040: Each planned call with a mentor is a record of its own, and how a live defense works

- **Status**: Proposed on 2026-12-27, as issue #43 describes it. The points under "Decided by engineering" wait for the owner.
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [0019](0019-mentor-fee-per-review.md), [0023](0023-stopping-a-project.md), [0024](0024-due-dates.md), [Commerce and ledger](../start-here/04-commerce-and-ledger.md), [Data model](../start-here/02-data-model.md), issue #43

## Context

A project had one kickoff time, which was overwritten when the call moved. The time of a cancelled call and the number of missed ones were read from the audit log. Nobody could see from the data why a due date had moved, and a second kind of call, the live defense, would have needed the same columns again.

## Decision

**One row in `live_sessions` for each time that was planned**, for a kickoff (`KICKOFF`) and for a defense (`DEFENSE`).

| Column | What it says |
|---|---|
| `mentor_assignment_id` | The mentor the call was planned with. A new mentor plans a new call, also at the same time |
| `outcome` | HELD, STUDENT_ABSENT, MENTOR_ABSENT, MOVED or CANCELLED. Null while it is planned |
| `outcome_at`, `outcome_by_id` | When it was said, and by whom |
| `replaces_session_id` | The call before this one, so the calls of a project and purpose are one chain |

- The database allows one planned call per project and purpose, one first call, and one that follows each. A call never moves: another time is a new row. None is deleted.
- A reported outcome can still be corrected into another report. MOVED and CANCELLED are final. Until when staff may correct a kickoff is decided by the action, as before ([0023](0023-stopping-a-project.md)).
- `src/lib/learning/calls.ts` is the only place that writes these rows, except `endRunWork`, which calls off what was ahead when a project ends.

**The old columns stay, and say the same.** The refund rules, the due dates and the pages read `mentorKickoffAt`, `kickoffOutcome` and the two "missed" times on the project, and `kickoffUrl` on the assignment. Each action writes the rows and the columns in one transaction, under the project's lock. `tests/integration/call-records.test.ts` compares them after every step. A later step moves the readers and then removes the columns.

**Example.** Meera's mentor misses the call on 3 March, and it is held on 6 March. There are two rows: 3 March "mentor absent", 6 March "held". Her due date moves by three days, and anybody can see why.

## The live defense

A Capstone or Flagship cannot be passed without one. It comes after everything a mentor reviews is handed in, and before the final marking. `defensePlan` (`src/lib/learning/defense.ts`) is the only place that counts, and the actions are in `src/actions/defense.ts`.

| What happens | Rule | Whose rule |
|---|---|---|
| The mentor or staff plan it | A time and a Meet, Zoom or Teams link together. A mentor at most 30 days ahead, and not after the licence that pays ends | Engineering |
| Until the call, and after a pass | The steps a mentor reviews can't be handed in again: the defense is about this work | Engineering |
| The mentor did not come | A new call. The days from the missed one to the new one move the due date. No fee, and it counts as nothing | Recommended in #43 |
| The student did not come | One free new call. After a second missed one only staff can allow another | Recommended in #43 |
| Not passed | Repeated once, with the same fee. More only if staff allow it | Recommended in #43 |
| Who says so | The student that the mentor did not come, the mentor either, each 15 minutes after the start. Staff correct it until the next one is decided. PASS or FAIL is only the mentor's | #43 and engineering |
| The record | The mentor writes the reason, and the student reads it. The call is never recorded | The owner, 27 December 2026 |

**How it fits the other rules.**

- *Final marking.* A PASS needs a passed defense. A FAIL waits as long as the student has done their part and has a defense to come, also after the due date. Someone who never finished the work can be failed after the date without one.
- *Fee.* Each defense that is decided is one review and pays its fee once, by the same recipe and key as every review ([0019](0019-mentor-fee-per-review.md)). The lowest price of a project covers two. One that staff allow on top is paid by the platform, like an extra review.
- *Due dates.* The mentor has 3 days to plan it, and the final marking is due 3 days after the call. Days beyond that are given back as for any late review ([0024](0024-due-dates.md)).
- *Refunds.* A missed defense opens no refund. A mentor has usually given a first review by then, which ends it; where not, a decided defense is the first review ([0023](0023-stopping-a-project.md)). While a refund is open nothing about a defense happens, and one whose time came meanwhile gets a new time. If the mentor is lost for 7 days, the full refund opens as before.
- *A new mentor.* The planned call is off, and the new mentor plans one with their own link. What was passed or failed before still counts.
- *Appeal.* A passed defense stands. If the project failed without one, an accepted appeal brings one more with the different mentor, who then marks. There is still one appeal.
- *Another review after a FAIL.* The same: a passed defense stands, and one more comes only if none is left.
- *Contracts and licensed runs.* The same rules and fees. The run, and with it a planned defense, ends with the licence.

**Example.** Farid holds his defense on Friday and can't say why his limiter works: FAIL, with the reason. On Sunday he repeats it and passes. The mentor marks the project on Monday. She is paid for two defenses, and the price covered both.

The database refuses a decided defense without a call that was held by the same mentor, without a reason, and a second one for the same call.

**Not on sale yet.** `LIVE_DEFENSE_AVAILABLE` stays false until the owner says yes. Nothing about a defense asks it: it only decides whether such a project can be started.

## Decided by engineering, waiting for the owner

1. **A call that ends with its project has no person.** A refund at the bank or the end of a licence is nobody's click. Every other outcome needs one.
2. **Projects from before get no rows from the migration.** No hosted database has one. Demo data that has only the columns gets its rows the first time its kickoff changes (`kickoffCalls`), and a report in it is put down as the mentor's.
3. **A call whose time passed before its project ended keeps waiting for its report.** The project comes back when its refund fails.
4. **A defense that staff allow after two missed calls takes the place of the one missed.** The student can then still repeat it once, so the platform never pays for more defenses than the price covers.
5. **Days given for a missed defense stay when the report turns out wrong.** They are days the student waited for a new call.

## Rejected

- **A table for calls only.** A class, a call and a defense share time, host, link and state, and `ProjectReview` already points at a session.
- **Moving the readers in the same change.** The refund rule reads the columns. Changing where a time is stored and what depends on it in one step would leave no way to compare the two.
- **Filling the columns by a database trigger.** The rules about what a new time keeps are in TypeScript and tested there; a second copy in SQL could differ.

- **`DEFENSE_PENDING` as a stage.** The status exists and stays unused. Where a defense stands follows from the calls and reviews; a stored status would have to be kept right by every action.
- **A defense only for work that would pass.** The mentor would have to decide before the call, and the student would read the result from whether there is one.
- **A full refund when the mentor misses it.** The reviews are done and paid by then. The owner's rule for the kickoff protects a student who has not started.

## Consequences

- The lowest price of a Capstone or Flagship rises by one defense fee. A saved price below it can't be bought at, and the studio has to raise it.

- A mentor's call is not a class. `NOT_A_CALL` keeps it out of the lists of classes and out of `/join/<id>`, also for staff.
- The number of a mentor's absences is now the number of calls they missed. A report that was corrected and corrected back counts once; in the log it counted twice.

## Revisit when

Nothing reads the old columns any more, or a call needs more people than one student and one mentor.
