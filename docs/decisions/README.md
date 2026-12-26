# Decision records

One record per decision. Each says what was decided, what was rejected and why, and what
would make us revisit it. Business decisions are kept in Notion (Elluminar / Decision Log), not here.

| # | Decision | Landed |
|---|---|---|
| [0001](0001-modular-monolith.md) | One Next.js modular monolith | Yes |
| [0002](0002-host-on-vercel-mumbai.md) | Host on Vercel in Mumbai | No: hosting pull request |
| [0003](0003-database-and-data-api.md) | Supabase Postgres, Data API closed, separate production database. Amended by 0017 | Partly: lock-down and migration landed; production database pending |
| [0004](0004-tenant-isolation.md) | Tenant isolation by ownership predicate. Amended by 0015 | Yes (pull request #93) |
| [0005](0005-authorisation-policy.md) | One authorisation policy; no preview bypass. Amended by 0015 | Yes (pull request #93) |
| [0006](0006-payment-state-machine.md) | Payments bound to orders; compare-and-swap transitions. Amended by 0016 | Yes (pull request #93) |
| [0007](0007-postgres-as-the-queue.md) | Postgres is the queue; webhooks process inline | Yes (pull request #93) |
| [0008](0008-integration-tests-on-postgres.md) | Integration tests on real Postgres in CI | Yes (pull request #93) |
| [0009](0009-schema-freeze-stays.md) | Schema freeze stays; no table drops. Superseded by 0014 | Superseded |
| [0010](0010-stay-on-better-auth.md) | Stay on better-auth 1.6 | Yes |
| [0011](0011-fermion-parked.md) | Fermion stays parked | Yes |
| [0012](0012-credentials-verify-page-first.md) | Credentials: hosted verification page first | Yes |
| [0013](0013-docs-in-repo-confidential-in-notion.md) | Design in the repository; confidential material in Notion | Yes |
| [0014](0014-single-file-schema-rewrite.md) | One schema file, rewritten from scratch; additive-only resumes after the baseline | No: schema-rewrite pull request |
| [0015](0015-organization-and-typed-membership.md) | One Organization, a typed Membership, no Better Auth organization plugin | No: schema-rewrite pull request |
| [0016](0016-double-entry-ledger.md) | Double-entry ledger enforced by the database | No: schema-rewrite pull request |
| [0017](0017-new-supabase-project.md) | A new Supabase project in Mumbai with one baseline migration | No: owner creates the project at merge |

New records take the next number and are never renumbered. A superseded record stays and
links to its replacement.
