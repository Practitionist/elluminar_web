# ADR 0024: What a missed due date means for the student and for the mentor

- **Status**: Accepted on 2026-12-26 by the owner (the rules). The details under "Decided by engineering" wait for the owner.
- **Date**: 2026-12-26
- **Author**: Platform engineering
- **Related**: [0019](0019-mentor-fee-per-review.md), [0021](0021-project-reviews-and-frozen-runs.md), [0022](0022-public-credential-and-appeals.md), [0023](0023-stopping-a-project.md), [Async and reliability](../start-here/05-async-and-reliability.md), issue #31

## Context

A project had a due date that nobody was reminded of. The day after it the mentor could fail the student, also when the mentor's own late review was the reason. A review had a target per size of project, and nothing happened when it passed.

## Decision

**The owner's rules.**

| Who is late | What happens |
|---|---|
| The student | Reminders before the date. They can add 14 days, with one click, once per project. After that only staff add time. When the date has passed the mentor may mark the work as it is. Nothing fails by itself |
| The mentor | A review is due 3 days after the hand-in. A later one is listed for staff, and from day 7 staff are told to change the mentor. The student's due date moves by the days beyond 3. No refund right comes from it |
| The student, when staff allow another review | A project past its date gets the same 14 days as after a failed one |

**Days are days of the Indian calendar.** Work handed in on Monday, at any hour, is due for review by the end of Thursday. A due date has passed when its day is over, because the student is shown a day and not a time.

**The final marking is a review.** It has no row until it is given, so the run keeps when it is due (`ProjectRun.finalMarkingDueAt`): 3 days after the last step a mentor reviews was done, a new mentor took over or an appeal was accepted. Handing in a finished step again does not restart it. Steps the student checks alone are never waited for: not by the date, not by a PASS and not by a FAIL (confirmed by the owner on 27 December 2026).

**A day is given back once.** Late reviews, a time without a mentor and a missed kickoff all move the due date and can cover the same days. Each reason has its own rows in `ProjectDayCredit`, and the date moves only by days that no reason had yet (`giveDaysBack` in `src/lib/learning/due-dates.ts`). When staff correct a wrong report of a missed kickoff, the days given for it are taken away again, but not those lost for another reason too. The days of a late review are given when it is completed, when its mentor is replaced or leaves, and before staff add time counted from today.

**Example.** Asha's project is due on 20 January. She hands in a step on Monday 4 January. Ravi's review is due by Thursday 7 January and comes on Saturday 9 January, two days late: she is now due on 22 January and is told why. On 23 January she still has a step to do and adds 14 days: 5 February. She cannot do that again.

**A mentor cannot wait for the date to pass.** No final marking is given while a review is open, a FAIL no more than a PASS. A review that asks for changes leaves the student at least 3 full days: the due date becomes the end of the third day after it, if it was earlier. The student is told the date.

**A refund request stops the clock for both.** Nobody can work while it is open, or while a refund that failed is still owed. If the student then keeps the project, they get those days back and the mentor has 3 days from then.

## Decided by engineering, waiting for the owner

1. **The extension can also be taken after the due date**, until the mentor has marked the work or the new date would be past too. It always counts from the old date. It is refused before the project starts, while a kickoff is owed, during a refund request, without a mentor, while an appeal is marked and when everything the mentor marks is handed in: it would be wasted or the date moves anyway.
2. **Staff can add 1 to 90 days** on the projects page, from the due date or, if that has passed, from today. Not for a project of their own.
3. **A refund request decided on the day it was made gives no days.** Otherwise asking would be a way to get time.
4. **One period for every size of project.** The review time that used to be set per size (`ProjectTierSetting`) is gone.
5. **Email only where it matters**: the student a day before and a day after, the mentor a day before a review is due. All else is in the app. They use at most 30 of the 60 emails a day that reminders have.

Projects from a licence or a programme follow the same rules. The extension and time from staff stop at the end of the licence that pays, because the project ends with it. When that leaves no extra day they are refused, and the extension is not used up. Days given back are not cut off, so they still count if the licence is renewed; the project page says when the licence ends first.

## Changed on 27 December 2026: a table for the days

The first version read the days back out of the audit log, because it holds the same facts. Issue #113 (step 7) moves them to a table instead: in the log the facts have no type, no link and no rule, and a renamed line would have changed a student's date. No date and no number of days changes.

- Every time days are added there is a row: the four waits (a late review, no mentor, a missed kickoff, a refund request), the student's extension, time from staff, another review that staff allow, and the 3 days to make changes. The audit log is still written, as history.
- The database refuses a second extension of a run, a second row for the same reason and first day, and a second time to make the changes of one review. The run's lock comes first, so nobody sees these refusals.
- One row per late review would be wrong: staff can add time while a review is late, which gives the days until then, and the review gives the rest when it comes.
- Time from staff has no such rule. Two clicks add it once because the second sees another due date.
- Days taken away again keep their row, with `takenBackAt`.

The promised kickoff time and the number of absences reported are still read from the audit log. They move when the kickoff becomes a meeting of its own (#43).

## How others do it

- India: upGrad lets a student take an extension [themselves in the course](https://sites.google.com/upgrad.com/upgradhelpcenter/home/penalties-and-extensions/what-are-penalties). No published review time was found for an Indian platform.
- Abroad: Udacity says that a project review [can take up to a week](https://support.udacity.com/hc/en-us/articles/211532546-Project-review-timeline) at times.

Both were read as search results, not in full.

## Rejected

- **Failing a project by itself at the due date.** The owner's rule: a person decides.
- **One date up to which days were given.** A correction of an old kickoff report reaches back behind it.
- **A review row opened for the final marking.** It would count as a used review and as an open one, which blocks a PASS.
- **A new schedule.** The daily job and the 15-minute sweep carry everything.

## Consequences

- A project due on the last day of a slow review can run on for as long as the mentor is late, until staff change the mentor.
- `finalMarkingDueAt` is not filled in for projects that were complete before this change. There is no hosted database with any.

## Revisit when

Most students use the extension, or many reviews are late: then 3 days or the number of projects per mentor is wrong.
