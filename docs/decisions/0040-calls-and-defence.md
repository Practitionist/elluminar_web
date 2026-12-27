# ADR 0040: Each planned call with a mentor is a record of its own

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

## Decided by engineering, waiting for the owner

1. **A call that ends with its project has no person.** A refund at the bank or the end of a licence is nobody's click. Every other outcome needs one.
2. **Projects from before get no rows from the migration.** No hosted database has one. Demo data that has only the columns gets its rows the first time its kickoff changes (`kickoffCalls`), and a report in it is put down as the mentor's.
3. **A call whose time passed before its project ended keeps waiting for its report.** The project comes back when its refund fails.

## Rejected

- **A table for calls only.** A class, a call and a defense share time, host, link and state, and `ProjectReview` already points at a session.
- **Moving the readers in the same change.** The refund rule reads the columns. Changing where a time is stored and what depends on it in one step would leave no way to compare the two.
- **Filling the columns by a database trigger.** The rules about what a new time keeps are in TypeScript and tested there; a second copy in SQL could differ.

## Consequences

- A mentor's call is not a class. `NOT_A_CALL` keeps it out of the lists of classes and out of `/join/<id>`, also for staff.
- The number of a mentor's absences is now the number of calls they missed. A report that was corrected and corrected back counts once; in the log it counted twice.

## Revisit when

Nothing reads the old columns any more, or a call needs more people than one student and one mentor.
