# Decision records

One record per decision. Each says what was decided, what was rejected and why, and what
would make us revisit it. Business decisions are kept in Notion (Elluminar / Decision Log), not here.

| # | Decision | Landed |
|---|---|---|
| [0001](0001-modular-monolith.md) | One Next.js modular monolith | Yes |
| [0002](0002-host-on-vercel-mumbai.md) | Host on Vercel in Mumbai | Yes |
| [0003](0003-database-and-data-api.md) | Supabase Postgres, Data API closed, separate production database. Amended by 0017 | Lock-down and migration landed; the production project is created at launch |
| [0004](0004-tenant-isolation.md) | Tenant isolation by ownership predicate. Amended by 0015 | Yes (pull request old#93) |
| [0005](0005-authorisation-policy.md) | One authorisation policy; no preview bypass. Amended by 0015 | Yes (pull request old#93) |
| [0006](0006-payment-state-machine.md) | Payments bound to orders; compare-and-swap transitions. Amended by 0016 | Yes (pull request old#93) |
| [0007](0007-postgres-as-the-queue.md) | Postgres is the queue; webhooks process inline | Yes (pull request old#93) |
| [0008](0008-integration-tests-on-postgres.md) | Integration tests on real Postgres in CI | Yes (pull request old#93) |
| [0009](0009-schema-freeze-stays.md) | Schema freeze stays; no table drops. Superseded by 0014 | Superseded |
| [0010](0010-stay-on-better-auth.md) | Stay on better-auth, now on 1.7 | Yes |
| [0011](0011-fermion-parked.md) | Fermion stays parked. Superseded by 0032: Fermion is given up and removed | Superseded |
| [0012](0012-credentials-verify-page-first.md) | Credentials: hosted verification page first | Yes |
| [0013](0013-docs-in-repo-confidential-in-notion.md) | Design in the repository; confidential material in Notion | Yes |
| [0014](0014-single-file-schema-rewrite.md) | One schema file, rewritten from scratch; frozen from the first real customer data | Yes |
| [0015](0015-organization-and-typed-membership.md) | One Organization, a typed Membership, no Better Auth organization plugin. Amended by 0028 | Yes |
| [0016](0016-double-entry-ledger.md) | Double-entry ledger enforced by the database. Amended by 0019 | Yes |
| [0017](0017-new-supabase-project.md) | A new Supabase project in Mumbai with one baseline migration | Partly: the baseline exists; the owner creates the project |
| [0018](0018-access-grants.md) | Course access is a set of independent grants, not a status | Yes |
| [0019](0019-mentor-fee-per-review.md) | Mentors are paid a fixed fee per completed review, by the platform | Yes |
| [0020](0020-merge-and-migration-rules.md) | Who merges, and how a database change is approved and applied | Yes; the apply workflow waits for the first hosted database. The clean start is 0035 |
| [0021](0021-project-reviews-and-frozen-runs.md) | A number of mentor reviews per project; a run keeps the project it started with; the platform's own sales are its revenue | Yes; how a run keeps it is replaced by 0027 |
| [0022](0022-public-credential-and-appeals.md) | What a credential's public page shows, and one appeal per failed final marking | Yes; two privacy defaults and wording waiting for the owner |
| [0023](0023-stopping-a-project.md) | What a stopped project gives back, and what a missed kickoff does | Yes; details waiting for the owner, wording for a lawyer |
| [0024](0024-due-dates.md) | One extension for the student, 3 days for a review, and what happens when either is late | Yes; details waiting for the owner |
| [0025](0025-billing-a-college.md) | A college gets a proforma, pays, then gets the invoice; staff can let it start before it pays, or give a free trial | Yes; details waiting for the owner, questions for an accountant |
| [0026](0026-consumer-rules-2027.md) | Company details as settings, complaints with legal limits, the lowest price of 30 days beside a discount | Yes; the wording is approved as a draft, a lawyer checks it before the first sale |
| [0027](0027-project-versions.md) | A project has versions: an approved one never changes and stays on sale while the next is written | Yes; replaces the freezing part of 0021 |
| [0028](0028-buy-and-sell-sides.md) | An organisation sells and buys through two sides with their own approval; its type is a label | Yes; both sides at once are refused for now |
| [0029](0029-permission-table.md) | One table says what each role of an organisation may do; only an owner invites an admin | Yes; two details waiting for the owner |
| [0030](0030-one-product-table.md) | Courses, projects and plans are products in one table; a cohort is a variant of its course | Yes; three details wait for the owner |
| [0031](0031-chat-with-stream.md) | Chat for a project and for a cohort runs on Stream; our database decides who is in it | Code yes, off until an account exists; details waiting for the owner |
| [0032](0032-uploaded-video.md) | Uploaded lessons and class recordings on Cloudflare Stream, without copy protection; Fermion removed | Yes, untried until there is an account; recordings are switched off until their wording is approved |
| [0033](0033-three-database-designs.md) | Three database designs compared: what all share, what we took, what we rejected and what waits | Partly; the order is in issue #113 |
| [0034](0034-payout-lines.md) | A payout lists the entries it pays; staff prepare it, pay, then enter the reference | Yes; sent by hand until #57 |
| [0035](0035-one-clean-start.md) | The migrations before the first hosted database are folded into one, and CI proves that nothing was lost | Yes |
| [0038](0038-privacy-requests.md) | People get a copy of their data and can have their account erased after 7 days; one list decides about every table | Yes, switched off until the owner has approved the words |
| [0039](0039-reviews-from-buyers.md) | Reviews only from people who took the course or project; the filter sees the text and never the stars | Yes; details and wording waiting for the owner |
| [0040](0040-calls-and-defence.md) | Each planned call with a mentor is a record of its own, and how a live defense works | Yes, and the projects that need one stay off sale until the owner says yes; details waiting for the owner |

New records take the next number and are never renumbered. A superseded record stays and
links to its replacement.
