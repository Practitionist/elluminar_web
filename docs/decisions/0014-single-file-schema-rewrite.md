# ADR 0014: One schema file, rewritten from scratch, with a clean baseline migration

- **Status**: Accepted on 2026-11-11 by the owner. Landed with the schema rewrite. Clarified on 2026-12-26: the schema is frozen from the first real customer data, so until then the baseline may still be corrected in place. Supersedes [0009](0009-schema-freeze-stays.md).
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [Data model](../start-here/02-data-model.md), [0015](0015-organization-and-typed-membership.md), [0016](0016-double-entry-ledger.md), [0017](0017-new-supabase-project.md), issue old#43

## Context

[Decision 0009](0009-schema-freeze-stays.md) kept a 111-model schema, 34 models of which no application code used, and allowed only additive constraints. Look at what that schema had grown into:

- Three overlapping role systems, one of them a comma-separated string in `Member.role`.
- Better Auth's `organization` table and our `Tenant` kept as a one-to-one duplicate.
- `Json` columns on money and access paths (payout details, plan entitlements, coupon scope, invoice billing details), where no constraint or index can reach.
- A single-entry ledger with a cached balance.
- Timestamps without a time zone.
- Money rows exposed to `CASCADE` and `SET NULL` deletes.

The product is pre-launch. The database held 82 user rows, 81 of them seed data, and Razorpay was on test keys. Rebuilding is cheap now and gets more expensive with every real row. 0009's stance (never prune) existed to avoid a destructive change against live data; with no live data that reason is gone.

## Decision

Replace the multi-file schema with one file, `prisma/schema.prisma`, applied by one baseline migration, `prisma/migrations/0_init/migration.sql`. After the baseline, the freeze resumes and changes are additive only.

**Conventions, applied to every model:**

- Ids are UUIDv7: `@default(uuid(7)) @db.Uuid`, with every foreign key `@db.Uuid`. Prisma generates them, so Better Auth runs with its own id generation off.
- Tables are snake_case plural through `@@map`; multiword columns through `@map`. Prisma-side names stay camelCase.
- Every `DateTime` is `@db.Timestamptz(3)`.
- No `Json` columns. Structure is child rows or typed columns; Zod parses input at the edge.
- Money is `BigInt` minor units in `*Minor` columns plus a currency code; rates and scores are `Int` basis points in `*Bps` columns.
- Money, ledger, credential and audit edges are `ON DELETE RESTRICT`. Users are anonymised (`User.erasedAt`), never deleted.

**Pruning rule: a table is added in the pull request that first writes it.** The rewrite keeps 85 models (down from 111) and 88 enums. It drops the 34 unused models, plus gamification (`XpEvent`, `UserStreak`, `Badge`, `UserBadge`; reopened as issue old#102), Better Auth's team and role tables, `PayoutAccount` and `MentorAvailabilityWindow`. The last two return, with their columns, in the pull request that first writes them (first-payout KYC and mentor scheduling). Code that read `Tenant.payoutDetails` or `MentorProfile.availability` drops those reads.

**What lives where.** Everything Prisma can express, including partial unique indexes, is in `prisma/schema.prisma`. Everything it cannot (CHECK constraints, expression uniques such as `lower(email)`, `NULLS NOT DISTINCT`, full-text GIN indexes, the ledger triggers, row-level security) is in the "Hand-written invariants" section of the same migration file. `tests/integration/schema.test.ts` asserts the hand-written part against a real Postgres.

**Partial indexes.** The generator enables Prisma's `partialIndexes` preview feature, so a partial unique such as "one open refund per order item" is declared in the schema with `where: raw(...)`. Postgres stores a predicate written with `IN (...)` in a different form (`= ANY (ARRAY[...])`), which made `prisma migrate diff` report drift. Every such predicate is therefore written as an `OR` chain, which round-trips unchanged. `refunds_open_per_order_item_key` is the example. The preview feature is a risk we accept: if a Prisma release changes it, the symptom is a non-empty `migrate diff` against a freshly migrated database.

**Verification.** The baseline was applied to a throwaway local PostgreSQL 16 and checked: the migration applies cleanly, row-level security is on for every table, and `prisma migrate diff` between the database and the schema is empty. CI applies it again on `postgres:17` in the integration job, which is the gate. The hand-written section requires PostgreSQL 15 or later because of `NULLS NOT DISTINCT`.

## Rejected

- **Keep the 111-model schema and fix it additively (0009).** Additive changes cannot remove a `Json` column, a duplicate tenant table or `SET NULL` on a money edge. It also leaves 34 dead tables that mislead every reader.
- **A staged migration (rename, backfill, then drop) per concern.** The right tool for live data; here it is months of work to protect 81 seed rows.
- **Keep the multi-file schema.** One-domain-per-file made cross-domain relations (ledger to order item, credential to project instance) hard to review. One sectioned file reads top to bottom.
- **Keep a nullable ledger idempotency key, `Json` snapshots and a cached balance "for later".** These are the defects being removed; see [0016](0016-double-entry-ledger.md).

## Consequences

- `prisma/models/` and the five old migrations are deleted. They remain in git history on `dev`.
- Every application file that names a renamed model or field changes in the same pull request; this is a large mechanical diff.
- The old database is not migrated ([0017](0017-new-supabase-project.md)).
- Additive-only discipline resumes after the baseline: new tables, columns and constraints only, each in a new migration. How migrations are approved is now in [0020](0020-merge-and-migration-rules.md).
- The schema audit script and the `db:audit` script are retired: a single file plus the integration tests replace them.

## Revisit when

A Prisma release makes `partialIndexes` unstable or drops it, or the first real customer data exists and a restructure is proposed (it then needs expand-and-contract, not another rewrite).
