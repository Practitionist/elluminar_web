# ADR 0035: One clean start: the migrations before the first database become one

- **Status**: Accepted on 2026-12-27 by the owner (one starting file). How it is proven is engineering's.
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [Data model](../start-here/02-data-model.md), [0014](0014-single-file-schema-rewrite.md), [0017](0017-new-supabase-project.md), [0020](0020-merge-and-migration-rules.md), issue #113

## Context

The clean-up of the database left 26 migrations. They rename tables, replace one function three times and convert rows that no hosted database ever had. A reader had to replay them in their head to know a rule of today. No hosted database exists, so this is the last moment at which the history can be replaced without a cost.

The danger is silent loss. Prisma writes tables, keys and plain indexes. It drops everything written by hand: checks, triggers, functions, `NULLS NOT DISTINCT`, row-level security, revoked rights and rows. Its own drift check does not see that they are gone.

## Decision

- **One folder, `prisma/migrations/0_init`.** Part 1 is generated from `prisma/schema.prisma`. Part 2 holds every hand-written rule once, in its last version, grouped by what it protects. Conversions of old rows are gone, and so are the tests that replayed them.
- **Nothing changes in the database.** Names, definitions, rights and the order of enum values are the same. Three checks still compare an enum as text for this reason only.
- **CI proves it.** The job `clean-start` builds one database from the old migrations and one from `0_init`, and `scripts/ci/compare-databases.mts` describes both from Postgres' catalogs and fails on any difference. `tests/integration/compare-databases.test.ts` makes one change of each kind and checks that it is noticed.
- **The old migrations are read from Git**, from the last commit that had them, by its full SHA. That commit is in the history of the pull request, which GitHub keeps after a squash merge.
- **The job is temporary.** It builds only `0_init`, so later migrations do not disturb it. The first pull request after the merge removes it, because its answer can no longer change. The script and its tests stay.

The order of the columns inside 29 tables differs, because the old migrations added columns at the end. The job reports it and does not fail: no code and no SQL reads a column by its place. Everything names its columns.

## Rejected

- **Prisma's own squash alone.** It loses the hand-written rules.
- **A dump of the finished database as the migration.** Complete, but without the reasons beside the rules, and in an order nobody can read.
- **A copy of the old migrations in the repository.** Four thousand lines that would have to be deleted again.
- **Comparing two `pg_dump` files.** They differ by the order of columns and by the made-up id of a row, and those differences would hide a real one.

## Consequences

- **A database made before this must be created again**, in practice a developer's local one (`dropdb`, `createdb`, `pnpm db:deploy`). Prisma sees that `0_init` was applied and does nothing, whatever is in it.
- The pull request needs the `schema-approved` label, because it deletes migrations.
- From the first hosted database on, `0_init` is never edited again.

## Revisit when

The migrations become many again. A live database makes it a different task: it must be told that the new file is already applied.
