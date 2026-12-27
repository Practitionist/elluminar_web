# ADR 0022: What a credential's public page shows, and one appeal per failed final marking

- **Status**: Accepted on 2026-12-27 by the owner: 14 days to appeal, and one appeal per failed marking. The points under "Waiting for the owner" are engineering's defaults.
- **Date**: 2026-12-26
- **Author**: Platform engineering
- **Related**: [0012](0012-credentials-verify-page-first.md), [0019](0019-mentor-fee-per-review.md), [0021](0021-project-reviews-and-frozen-runs.md), [Data model](../start-here/02-data-model.md)

## Context

The final marking was one number typed by the mentor, so the public page had no scores to show, although the home page promised them. The page named the mentor without having asked, and printed the free text of a revocation. A student who thought a FAIL was wrong could only write to support.

## Decision

**Final marking.** Every criterion of the run's own guide gets a score. The server computes the result from the weights. The mentor still decides PASS or FAIL.

**Public page.** The link is unlisted, but anyone who has it can open it.

| Shown | Rests on |
|---|---|
| Holder, title, issuer, date | The credential itself. An erased holder is not named |
| Start of the brief the run started with | The project's own page shows its brief. While that page is not open to the public, there is none |
| Criteria, weights, levels, scores, overall result | The home page's promise. The student can hide the scores, per credential |
| The mentor's name | The mentor's recorded consent, off by default. Otherwise "a mentor approved by" the platform |
| How many reviews the project includes | A fact about the project |

Never shown: what the mentor wrote, email addresses, the student's work, failed markings, an appeal, and how many reviews the run used, because more than the usual number tells of a failed one. A revoked credential shows no reason; a refund is named, so that it does not read as misconduct.

**Appeal.** One per FAIL, within 14 days, with a reason. Staff decide. If they accept, a different mentor marks the same work, and that verdict supersedes the first and cannot be appealed. It is the extra review staff can already allow. The student cannot decide it. A member of staff who gave the FAIL can accept the appeal but not decline it: they can send the work to someone else, but not turn down a complaint about their own marking. Work with a reviewed step that was never handed in cannot pass as it is, so it cannot be appealed; staff can allow another review instead. A refund request is decided before an appeal, and there is no appeal once what paid for the project was refunded or ended. A student whose college moved to a new licence can appeal by the same rules while that licence pays and has a mentored run of the project left; accepting the appeal moves the project to it (the owner's decision of 27 December 2026).

**Example.** Asha fails with 58% and appeals: her tests were not counted. Staff accept and choose Ravi. He does not see the first scores, and passes the work with 74%. Asha gets her credential. Its page shows 74% and nothing about the first marking. Both mentors are paid for one final marking each.

## Rejected

- **Naming the mentor because the home page says so.** The student cannot consent for the mentor, and no page tells mentors about it.
- **Scores hidden until the student turns them on.** The proof is the scores, and only the student has the link at first.
- **Appealing a PASS.** Marking it again could take back a credential already shared.
- **New work with an appeal.** That is the other way back: fix the work, and staff allow another review.
- **A fee for an appeal.** A new price is the owner's decision.

## Waiting for the owner

The two privacy defaults and new wording for the privacy page. The 14 days are a choice, not a finding: a Cornell course gives [7 days](https://www.cs.cornell.edu/courses/cs3110/2019sp/regrades.html) for a regrade. No Indian platform's rule was found.

## Consequences

- With one person on the team who also gave the FAIL, every appeal of it is accepted, and each costs a review fee. It waits until a second mentor is active.
- An accepted appeal costs the platform one more final fee, whatever the result.
- An accepted appeal puts the run back in progress, so the rules for runs in progress apply: if the new mentor leaves and none replaces them for 7 days, a student who paid can ask for a full refund.

## Revisit when

Many appeals are accepted, which would mean that the marking differs between mentors, or an employer says what the page lacks.
