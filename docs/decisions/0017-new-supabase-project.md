# ADR 0017: A new Supabase project in Mumbai, with one squashed baseline migration

- **Status**: Accepted on 2026-11-11 by the owner. The baseline migration has landed; the owner creates the project. Amends [0003](0003-database-and-data-api.md).
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [Data model](../start-here/02-data-model.md), [Security](../start-here/06-security.md), [0014](0014-single-file-schema-rewrite.md), issue old#107

## Context

The existing project holds no customer data, and its schema is one that the rewrite ([0014](0014-single-file-schema-rewrite.md)) replaces in every table. Migrating the data would mean mapping ids to UUIDv7, splitting JSON into rows and reposting ledger entries for no benefit. Its several migrations, the row-level-security lock-down among them, fit in one baseline.

## Decision

- **Create a new Supabase project in `ap-south-1` (Mumbai)** and apply the squashed `0_init` migration to it. No data is carried over.
- **This project is the development database**: deploy previews, local runs and practice deployments use it, and it never holds real data. Production gets a project of its own at launch, before the first real user ([0003](0003-database-and-data-api.md)).
- **The baseline includes the lock-down.** Row-level security is enabled on every table with no policies, grants and default privileges are revoked from `anon`, `authenticated` and `service_role`, and function execution is revoked from `PUBLIC` (the "Close Supabase's Data API" section of `0_init`). A new database therefore starts closed.
- **Seed data is loaded only by the owner**, with the guard in `prisma/seeds/guard.ts`: a non-local database needs `SEED_ALLOW_REMOTE_TARGET` set to its `user@host:port/database`, and gets reference data only unless `SEED_SCOPE=demo` is explicit. The commercial seed values come from `SEED_*` environment variables, which have no defaults in git.

**Owner steps** (value kept in Notion where noted):

1. Create the Supabase project in `ap-south-1`. Confirm the Data API is switched off in its settings.
2. Set `DATABASE_URL` (transaction pooler, port 6543) and `DIRECT_URL` (session pooler, port 5432) on the hosting provider.
3. Apply the migrations with the "DB migrate" workflow ([0020](0020-merge-and-migration-rules.md)), then run the seed with `SEED_SCOPE=reference` and `SEED_ALLOW_REMOTE_TARGET=postgres.<project-ref>@<pooler host>:5432/postgres`. The commercial values come from the owner's Notion workspace (Elluminar / Business Model & Pricing). The full steps are in the [deployment runbook](../deployment/01-deployment-runbook.md).
4. Add the `schema-approved` label to the pull request.

## Rejected

- **Migrate the old database in place.** The rewrite changes every table; data is seed only.
- **Reset the old project.** A clean project tests the baseline from nothing.
- **Create the production project now.** It would stand empty until launch. Tracked as part of the launch-day checklist, issue old#107.

## Consequences

- **Amends 0003.** The decision to stay on Supabase Postgres in Mumbai, row-level security with no policies, grants revoked and the Data API off is unchanged, and now lives in the baseline migration. The requirement for a separate production database before launch is unchanged (issue old#107). The old project's migration history is not carried over.
- Every preview can write to the development project. Do not put real data in it.
- If the baseline changes before launch, the new project is reset and redeployed; after launch, changes are additive migrations.

## Revisit when

The Data API or Realtime is needed from the browser.
