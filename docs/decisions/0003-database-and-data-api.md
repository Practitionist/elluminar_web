# ADR 0003: Supabase Postgres, Data API closed, separate production database

- **Status**: Accepted on 2026-11-11 by the owner. The lock-down and its migration have landed (pull request old#93); the separate production database has not.
- **Date**: 2026-11-11
- **Amended by**: [0017](0017-new-supabase-project.md) (a new Supabase project carries the lock-down in its baseline migration; the separate production database is still pending)
- **Author**: Platform engineering
- **Related**: [Security](../start-here/06-security.md), [Data model](../start-here/02-data-model.md)

## Context

Supabase exposes the `public` schema through a generated Data API. Prisma created all tables
there with row-level security off, and Supabase's default privileges granted the public API
roles full rights. The application uses Prisma only. Production, staging and previews share
one database. See the incident in `docs/start-here/06-security.md`.

## Decision

- Stay on Supabase Postgres in Mumbai.
- Row-level security enabled on every `public` table with **no policies**, grants revoked from
  `anon` and `authenticated`, default privileges changed so new tables start closed. Shipped as
  a migration and checked by a test.
- Switch the Data API off in project settings.
- Create a separate production database before launch. Non-production never points at it.
- Demo seed data never goes into production.

## Rejected

- **Moving tables out of `public`.** A large migration for the same effect.
- **Leaving row-level security off because the key "is not used".** The key is public by
  design.
- **Supabase branching for previews.** Paid, and unnecessary until there is real data to
  protect from previews.

## Consequences

- Prisma connects as the table owner, which is not restricted unless row-level security is
  forced. Never set `FORCE ROW LEVEL SECURITY` without adding policies.
- The Supabase advisor reports "RLS enabled, no policy" on every table. That is the intended
  state.

## Revisit when

A feature needs the Data API or Realtime from the browser. It then needs real policies,
table by table.
