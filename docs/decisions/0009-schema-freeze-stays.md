# ADR 0009: The schema freeze stays; additive constraints only; no table drops

- **Status**: Superseded by [0014](0014-single-file-schema-rewrite.md). It was accepted on 2026-11-11 by the owner. The freeze it kept now resumes after the `0_init` baseline, as additive-only changes.
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [Data model](../start-here/02-data-model.md), issue old#43
- **Superseded by**: [0014](0014-single-file-schema-rewrite.md)

## Context

The schema has 111 models, 34 of them unused by application code. CI blocks any change under
`prisma/` without the `schema-approved` label (issue old#43). The correctness work needs a few
constraints.

## Decision

- Keep the freeze and the label.
- The correctness pull request adds only what correctness needs: a unique index on
  `Payment(provider, providerOrderRef)`, a partial unique index on open refunds, invoice
  series rows, and the row-level-security migration.
- Do not drop unused tables. Record them in `docs/start-here/02-data-model.md`.

## Rejected

- **Pruning unused tables now.** Destructive, and an unused table causes no incorrect
  behaviour.
- **Encoding new structure in JSON columns to dodge the freeze** where a constraint is
  needed. Constraints are the point.

## Consequences

- The schema keeps misleading names (`IdempotencyKey`, `Waitlist`) until a prune is approved.
- Check live data for duplicates before adding a unique index.

## Revisit when

Product direction formally closes a feature whose tables exist, and the owner approves a
prune as its own pull request.
