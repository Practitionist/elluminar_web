# ADR 0017: A new Supabase project in Mumbai, with one squashed baseline migration

- **Status**: Accepted on 2026-11-11 by the owner. Not yet landed; the owner creates the project when the schema-rewrite pull request merges. Amends [0003](0003-database-and-data-api.md).
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [Data model](../start-here/02-data-model.md), [Security](../start-here/06-security.md), [0014](0014-single-file-schema-rewrite.md), issue #107

## Context

The existing project holds seed data only (82 user rows, 81 of them seed) under a schema that the rewrite ([0014](0014-single-file-schema-rewrite.md)) replaces in every table. Migrating the data would mean mapping ids to UUIDv7, splitting JSON into rows and reposting ledger entries for no benefit. The old project also had five migrations, one of which was the row-level-security lock-down added after an incident.

## Decision

- **Create a new Supabase project in `ap-south-1` (Mumbai)** and apply the squashed `0_init` migration to it. No data is carried over.
- **One project serves production, deploy previews and local runs until launch.** That is acceptable only because there are no real users. It is the same posture as today, and the risk in [0003](0003-database-and-data-api.md) stands.
- **The baseline includes the lock-down.** Row-level security is enabled on every table with no policies, grants and default privileges are revoked from `anon`, `authenticated` and `service_role`, and function execution is revoked from `PUBLIC` (the "Close Supabase's Data API" section of `0_init`). A new database therefore starts closed.
- **Seed data is loaded only by the owner**, with the guard in `prisma/seeds/guard.ts`: a non-local database needs `SEED_ALLOW_REMOTE_TARGET` set to its `user@host:port/database`, and gets reference data only unless `SEED_SCOPE=demo` is explicit. The commercial seed values come from `SEED_*` environment variables, which have no defaults in git.

**Owner steps** (value kept in Notion where noted):

1. Create the Supabase project in `ap-south-1`. Confirm the Data API is switched off in its settings.
2. Set `DATABASE_URL` (transaction pooler, port 6543) and `DIRECT_URL` (session pooler, port 5432) on the hosting provider.
3. Run `pnpm db:deploy`, then the seed with `SEED_SCOPE=reference` and `SEED_ALLOW_REMOTE_TARGET=postgres.<project-ref>@<pooler host>:5432/postgres`. The commercial values come from the owner's Notion workspace (Elluminar / Business Model & Pricing). The full steps are in the [deployment runbook](../deployment/01-deployment-runbook.md).
4. Add the `schema-approved` label to the pull request.

## Rejected

- **Migrate the old database in place.** The rewrite changes every table; data is seed only.
- **Reset the old project.** The same result with the project's history of an open Data API still attached; a clean project also tests the baseline from nothing.
- **Split production from previews now.** Needed before launch, but not before the first real user. Tracked as part of the launch-day checklist, issue #107.

## Consequences

- **Amends 0003.** The decision to stay on Supabase Postgres in Mumbai, row-level security with no policies, grants revoked and the Data API off is unchanged, and now lives in the baseline migration. The requirement for a separate production database before launch is unchanged and still open (issue #107). The old project's migration history is not carried over.
- A preview can still modify the shared database. Do not put real data in it.
- If the baseline changes before launch, the new project is reset and redeployed; after launch, changes are additive migrations.

## Revisit when

The first real user signs up (split production from previews), or the Data API or Realtime is needed from the browser.
