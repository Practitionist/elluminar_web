# ADR 0020: Merge and migration rules

- **Status**: Accepted, 2026-12-26, by the owner. Replaces the approval parts of [0014](0014-single-file-schema-rewrite.md).

## Context

One person owns the product and agents build most of it. Waiting for the owner on every merge
stalls the work, while a database change that goes wrong is the most expensive mistake there is.
The owner asked for the rules already used in Familiarise, a sister product of the same size.

## Decision

- **Merging into `dev`:** the orchestrating session squash-merges after reading the diff, with
  every check green and no open review thread. The agent that built the change never merges it.
- **Questions for the owner:** prices, refund rules, access rules and legal wording that are not
  decided yet are asked before the merge.
- **Migrations:** each schema change is a new folder in the same pull request as its code. A folder
  already on `dev` is never edited. The one exception, under the `schema-approved` label, is
  correcting `0_init` while no hosted database exists.
- **Applying them:** merging changes no hosted database. A workflow applies pending migrations only
  after the owner approves the run. That workflow is planned with the first hosted database.
- **Releases:** `dev` to `prod` needs the owner's go-ahead each time.

## Alternatives

- The owner approves every merge. Safest on paper, but unread approvals add delay, not safety.
- Agents merge everything, databases included. Fast, but the owner would first see a harmful
  database change after it had happened.

## Consequences

- GitHub can require the checks only on a public repository or a paid plan. Until then the
  orchestrating session enforces them by hand.
- A schema change without a migration fails the drift check in the `integration` job.

## Revisit when

A second person joins, or the first real customer data exists.
