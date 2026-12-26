# ADR 0018: Course access is a set of independent grants, not a status

- **Status**: Accepted on 2026-12-26 by the owner. Landed with the data-model hardening.
- **Date**: 2026-12-26
- **Author**: Platform engineering
- **Related**: [Data model](../start-here/02-data-model.md), [Commerce and ledger](../start-here/04-commerce-and-ledger.md), [0004](0004-tenant-isolation.md), [0014](0014-single-file-schema-rewrite.md)

## Context

An enrollment held one source, one reference and one status. A learner can have several reasons to open the same course at once, so each new reason overwrote the last:

- A learner with a licence who also bought the course lost the licence link. A refund then closed the course although the employer was still paying for it.
- A cohort seat bought again after a refund took the money and granted nothing, because the row already existed.
- Every path that ended access (refund, lapse, seat revoke, licence end, the daily job) had to know which rows it was allowed to touch, and each had its own version of that rule.

## Decision

- **`Enrollment` is the learner's record**: progress, completion, first access. One row per user, course and cohort. It says nothing about access.
- **`EnrollmentGrant` is one reason they may open it**: `PURCHASE`, `SUBSCRIPTION`, `ORG_LICENSE`, `PROGRAM`, `FREE` or `ADMIN_GRANT`, with exactly the reference that source needs (a CHECK).
- **Access is derived.** A learner may open the course while any grant is live: not revoked, started, not expired. There is no cached status, so nothing can drift and an end date needs no job.
- **Ending a source revokes only its own grant**, with a reason. A revoked grant is final (a trigger); the same source granting again adds a row, so history stays readable.
- **One writer.** Only `src/lib/learning/access-grants.ts` inserts or revokes. It locks the enrollment, so concurrent grants take turns, and a partial unique per source stops a second open one.
- **A programme grant names the licence that paid for it**, so ending the seat or the licence finds it.
- **Project runs are not grants.** A run is a piece of work with one source and its own lifecycle. A licensed run names its licence and is withdrawn with it while unfinished.

**Worked example.** Meera's employer licenses "Data Pipelines" until March and she also buys it in January. She has two grants. In February she gets her purchase refunded: that grant is revoked with reason `REFUNDED` and she keeps studying on the licence. In March the licence ends and the course closes. In April she buys it again: a third grant opens it, with her progress where she left it.

## Rejected

- **Keep one source per enrollment and rank them.** Any ranking loses the lower source, which is the defect.
- **One enrollment per source.** Progress would split across rows, and "how far am I" would need merging.
- **A cached status kept in step by triggers.** It needs a job for expiry and a rule for every writer; the check it saves is one indexed lookup.

## Consequences

- Readers use `accessGrantingEnrollmentWhere`. Code that asked for an enrollment's status or source asks for its grants.
- Employer reports leave out a course the learner also holds themselves.
- A certificate earned only through a refunded purchase can be told apart from one another grant also stood behind.

## Revisit when

A learner's list of courses becomes slow because of the grant lookup, or access needs parts smaller than a course.
