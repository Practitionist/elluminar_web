# prisma

The schema, its migrations and the seed. The root `AGENTS.md` applies. Why it is built this way:
[ADR 0014](../docs/decisions/0014-single-file-schema-rewrite.md); what it contains:
[`docs/start-here/02-data-model.md`](../docs/start-here/02-data-model.md).

## Rules

1. Every change is a new folder in `prisma/migrations/`, in the same pull request as the code.
   CI fails a pull request that edits or deletes a migration already on `dev`, unless it carries
   the `schema-approved` label. That label is only for correcting `0_init` while no hosted
   database exists ([ADR 0020](../docs/decisions/0020-merge-and-migration-rules.md)).
2. Merging applies nothing. The owner approves each run against a hosted database.
   Additive only from the first real customer data: never rename, restructure or drop a core
   table or column. Before that, a removal ships after the release that stopped using it.
3. **One file.** All models live in `prisma/schema.prisma`, in sections (shared enums, identity,
   organizations, catalog, learning, projects, commerce, ledger, enterprise, credentials,
   community, platform). An enum sits directly below the model that uses it; an enum used by
   several models goes in the shared section at the top.
4. **A table is added in the pull request that first writes it.** Do not add a model for a
   feature that has no code yet.

## Conventions for every model

- Ids: `id String @id @default(uuid(7)) @db.Uuid`; every foreign key is `@db.Uuid`.
- Names: `@@map("snake_case_plural")` on the model, `@map("snake_case")` on each multiword
  field. Prisma names stay camelCase.
- Time: every `DateTime` is `@db.Timestamptz(3)`.
- No `Json` columns. Use child rows or typed columns, and parse input with Zod.
- Money: `BigInt` minor units in `*Minor` columns plus a currency code. Rates and scores: `Int`
  basis points in `*Bps` columns.
- Delete rules: `Restrict` on money, ledger, credential and audit edges; `Cascade` only for
  owned children. Users are anonymised, never deleted.
- Tenant-owned rows carry `organizationId` and reference their parent through
  `(organizationId, parentId)`; the parent declares `@@unique([organizationId, id])`.
- Partial unique indexes use `where: raw(...)` (the `partialIndexes` preview feature). Write the
  predicate as an `OR` chain, never `IN (...)`: Postgres stores `IN` as `= ANY (ARRAY[...])` and
  `prisma migrate diff` then reports drift.

## Migrations

5. Constraints Prisma cannot express (CHECKs, expression uniques such as `lower(code)`,
   `NULLS NOT DISTINCT`, full-text GIN indexes, triggers, reference rows) go in the
   "Hand-written invariants" section of the migration, never only in code.
6. Migrations are applied with `prisma migrate deploy` only: to a hosted database by
   `.github/workflows/db-migrate.yml` after the owner's approval, to a local one with
   `pnpm db:deploy`. Never `prisma db
push`, `prisma migrate dev` or `prisma migrate reset`: the database is shared by production,
   previews and local runs until launch ([ADR 0017](../docs/decisions/0017-new-supabase-project.md)).
7. **Row-level security and a revoke on every new table.** A table's migration enables row-level
   security (no policies) and revokes `anon`, `authenticated` and `service_role`; a new function
   sets `search_path = public, pg_temp`. `tests/integration/schema.test.ts` fails if a `public`
   table lacks row-level security, an API role holds a privilege, or a function's `search_path` is
   not pinned. Never add `FORCE ROW LEVEL SECURITY` without policies.
8. Ledger, audit, invoice and consent rows, completed reviews and revoked access grants are final.
   Do not add an update or delete path ([ADR 0016](../docs/decisions/0016-double-entry-ledger.md));
   a new table of this kind also gets a `BEFORE TRUNCATE` trigger.

## Correcting `0_init`

Only while no hosted database exists ([ADR 0035](../docs/decisions/0035-one-clean-start.md)).

- `node scripts/ci/regenerate-init.mts` writes the generated part again from `prisma/schema.prisma`, offline, and
  leaves the hand-written part alone. Change a hand-written rule in the file itself.
- Postgres keeps the order of enum values, and Prisma's drift check does not look at it. Add a value at the end.
- A change that still arrives as an old migration folder, from a branch the fold was built on:
  1. Merge that branch. Keep the old folders deleted, and note the full SHA of its last commit.
  2. Read `git diff <SHA in ci.yml> <new SHA> -- prisma/migrations`. Carry each hand-written rule into its group in
     `0_init`, as its final version. Leave out conversions of rows. Delete a folder that is new.
  3. Run `node scripts/ci/regenerate-init.mts`.
  4. Put the new SHA in the job `clean-start` of `.github/workflows/ci.yml`. That job then says whether anything is missing.

## Seed

9. Never run `pnpm db:seed` against a remote database. It refuses a non-local database unless
   `SEED_ALLOW_REMOTE_TARGET` names it exactly as `user@host:port/database`; only the owner sets
   that. `SEED_SCOPE=reference` loads reference data only, and is the default for a remote
   database; demo data there needs an explicit `SEED_SCOPE=demo`.
10. The seed reads its commercial values from the environment: `SEED_COMMISSION_BPS`
    and one `SEED_MENTOR_FEE_<TIER>_<REVIEW>_MINOR` per review a tier can
    have (`prisma/seeds/commercial.ts` lists them). There are no defaults in git; a missing value
    fails the seed with a pointer to Notion (Elluminar / Business Model & Pricing). The company's
    details for invoices (six `SEED_SELLER_*`) are optional but all or none; `SEED_SELLER_GSTIN` with
    `SEED_SELLER_SAC_CODE` switches GST on, and a seed without them never switches it off.

## Checks that need no database

`pnpm db:validate`, `pnpm db:generate`.
