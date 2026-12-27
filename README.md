# elluminar

A learning platform where the outcome is reviewed work: practitioner-led courses (live cohorts and self-paced), role tracks, and mentor-graded projects (Sprint, Capstone, Flagship) that end in a verifiable credential. Sold to individuals through creator storefronts and one cart, and to companies and universities through licences and programmes.

Documentation: [`docs/`](docs/README.md) (start-here overviews, decisions, product direction, deployment). Agent and contributor rules: [`AGENTS.md`](AGENTS.md). The backlog lives in [GitHub issues](https://github.com/Practitionist/elluminar_web/issues). Confidential business material is in the Elluminar Notion workspace, not in this repository.

## Subsystem map

The platform is 25 subsystems in 5 areas, made up of 113 parts. Each row names the parts, where the code starts, and the documentation that exists today. "No doc yet" means no dedicated page exists; nothing is invented to fill the gap. The indexes are [`docs/README.md`](docs/README.md) and [`docs/start-here/README.md`](docs/start-here/README.md).

| Area | Subsystem | Parts | Code | Documentation |
|---|---|---|---|---|
| **Identity and tenancy (3)** | Authentication and onboarding | email and password with verification; Google sign-in; two-factor; password reset; invitations; onboarding; organisation single sign-on is not built (old#97) | `src/lib/auth/index.ts`, `src/lib/auth/organizations.ts`, `src/app/(auth)`, `src/app/onboarding` | [Tenancy and authorisation](docs/start-here/03-tenancy-and-authorisation.md) (sessions), [decision 0010](docs/decisions/0010-stay-on-better-auth.md) |
|  | Authorisation and tenancy | platform roles; organisation roles; tenant type and status; the ownership rule; guarded action clients; rate limiting | `src/lib/auth/session.ts`, `src/lib/auth/tenant-access.ts`, `src/lib/safe-action.ts`, `src/lib/rate-limit.ts` | [Tenancy and authorisation](docs/start-here/03-tenancy-and-authorisation.md), decisions [0004](docs/decisions/0004-tenant-isolation.md) and [0005](docs/decisions/0005-authorisation-policy.md) |
|  | Organisations and applications | creator applications; company and university applications; admin review and approval; members, roles and invitations; organisation settings | `src/actions/tenant.ts`, `src/actions/members.ts`, `src/actions/enterprise-tenant.ts` | [Tenancy and authorisation](docs/start-here/03-tenancy-and-authorisation.md) (model) |
| **Catalogue and learning (7)** | Catalogue, storefronts and marketing site | marketplace listings; course and project pages; creator storefronts; categories; landing and pricing pages | `src/lib/catalog.ts`, `src/app/(marketing)`, `src/app/(storefront)` | No doc yet |
|  | Course authoring | courses and settings; sections and lessons; lesson resources; cohorts; live sessions; submit for review and publish | `src/actions/course.ts`, `src/actions/resources.ts`, `src/actions/live.ts`, `src/app/(studio)` | No doc yet; see [requirements](docs/product/02-requirements.md) |
|  | Learning delivery | course player; entitlement; progress and completion; drip unlock; learner dashboard | `src/actions/learning.ts`, `src/lib/commerce/entitlements.ts`, `src/lib/learning/enrollment.ts`, `src/lib/learning/lesson-access.ts` | No doc yet; see [requirements](docs/product/02-requirements.md) |
|  | Assessment | quizzes and attempts; assignments and file submissions; grading queue; completion gates before a credential | `src/actions/submissions.ts`, `src/lib/learning/quiz.ts`, `src/lib/learning/grading-queue.ts` | No doc yet; see [requirements](docs/product/02-requirements.md) |
|  | Mentor-guided projects | project authoring and rubrics; project runs; mentor vetting and assignment; step submissions and reviews; final verdict; live defense (built; Capstone and Flagship are not on sale yet) | `src/actions/projects.ts`, `src/actions/project-work.ts`, `src/actions/mentor.ts`, `src/app/(mentor)` | No doc yet; see [requirements](docs/product/02-requirements.md) |
|  | Credentials and portfolio | credential issuance; public verification page; certificate view; public portfolio page and its editor | `src/lib/credentials/issue.ts`, `src/app/(marketing)/verify`, `src/lib/portfolio` | [Decision 0012](docs/decisions/0012-credentials-verify-page-first.md) |
|  | Community | course discussions; in-app notifications with a choice for each kind (leaderboard, streaks and badges were removed with the schema rewrite, old#102) | `src/actions/discussions.ts`, `src/actions/notifications.ts` | No doc yet |
| **Commerce (5)** | Cart, pricing and coupons | cart (signed-in and anonymous); price resolution and GST; member discounts; coupons and their seller scope; what may be sold | `src/actions/cart.ts`, `src/lib/commerce/cart.ts`, `src/lib/commerce/pricing.ts`, `src/lib/commerce/totals.ts` | [Commerce and ledger](docs/start-here/04-commerce-and-ledger.md) |
|  | Checkout, payments and fulfilment | order creation; Razorpay adapter; browser confirmation; webhook confirmation; fulfilment (access, ledger, invoice) | `src/actions/checkout.ts`, `src/lib/commerce/fulfillment.ts`, `src/lib/payments/razorpay.ts` | [Commerce and ledger](docs/start-here/04-commerce-and-ledger.md), [decision 0006](docs/decisions/0006-payment-state-machine.md) |
|  | Subscriptions and credits | plans and mandates; confirmation; renewal and lifecycle events; project credits per period | `src/actions/subscribe.ts`, `src/lib/commerce/subscriptions.ts` | [Commerce and ledger](docs/start-here/04-commerce-and-ledger.md) |
|  | Refunds | refund policy and request; admin decision; provider refund; reversal (access, ledger, credit note) | `src/actions/refunds.ts`, `src/lib/commerce/refunds.ts` | [Commerce and ledger](docs/start-here/04-commerce-and-ledger.md) |
|  | Ledger, payouts and invoices | ledger accounts and entries; creator earnings; manual payouts; invoice and credit-note numbering; plain invoices without tax until the company registers for GST; the invoice page to download; the registration-limit notice | `src/lib/commerce/invoices.ts`, `src/lib/commerce/ledger.ts`, `src/actions/ops.ts` | [Commerce and ledger](docs/start-here/04-commerce-and-ledger.md) |
| **Institutions (3)** | Licences, seats and credit pools | licences (programme, catalogue, credit pool); manual licence payments; roster import and seats; credit-pool redemption | `src/actions/license.ts`, `src/actions/roster.ts`, `src/lib/enterprise/credit.ts`, `src/actions/org-catalog.ts` | No doc yet; see [requirements](docs/product/02-requirements.md) |
|  | Programmes | programmes and items; unlock order; programme cohorts; bulk enrolment and fan-out; progress roll-up | `src/actions/program.ts`, `src/lib/enterprise/fanout.ts`, `src/lib/enterprise/program-progress.ts` | No doc yet; see [requirements](docs/product/02-requirements.md) |
|  | Reports | report exports; background generation and retry; numbers for the owner and for studios | `src/actions/reports.ts`, `src/lib/enterprise/reports.ts`, `src/lib/numbers` | [Numbers](docs/product/05-numbers.md) |
| **Platform operations (7)** | Admin back office | tenant and mentor review; content moderation; project and mentor matching; orders, refunds and payouts; licences and coupons; feature flags | `src/app/(admin)` | No doc yet |
|  | Webhooks, scheduled jobs and recovery | webhook inbox; Razorpay event processing; sweeper (events, refunds, unpaid orders); daily maintenance | `src/lib/commerce/razorpay-events.ts`, `src/lib/commerce/reconcile.ts`, `src/app/api/cron/sweep/route.ts`, `src/app/api/cron/maintenance/route.ts` | [Async and reliability](docs/start-here/05-async-and-reliability.md), [decision 0007](docs/decisions/0007-postgres-as-the-queue.md) |
|  | Files and media | uploads and storage; media cleanup; uploaded video, captions and class recordings (off) | `src/lib/storage.ts`, `src/lib/learning/uploads.ts`, `src/lib/video/assets.ts`, `src/lib/learning/class-recording.ts` | [Decision 0032](docs/decisions/0032-uploaded-video.md) |
|  | Email | transactional email; delivery guard (live, allowlist, log) | `src/lib/email/index.ts`, `src/lib/email/delivery-guard.ts` | [Async and reliability](docs/start-here/05-async-and-reliability.md) |
|  | Observability | error, log and trace capture; cron monitor; quota throttle | `sentry.server.config.ts`, `src/lib/sentry-env.ts`, `src/lib/observability/throttled-capture.ts` | [Async and reliability](docs/start-here/05-async-and-reliability.md) (open items) |
|  | Security, privacy and legal pages | database lock-down; trust boundaries; terms, privacy and refund-policy pages; anonymisation, data export and erasure (not built, issue #51) | `src/lib/http-guards.ts`, `src/lib/brand.ts` | [Security](docs/start-here/06-security.md), [decision 0003](docs/decisions/0003-database-and-data-api.md) |
|  | Infrastructure, deployment and CI | hosting; database and migrations; environments; CI (verify, integration, schema freeze, docs check); seed | `vercel.ts`, `prisma/migrations/`, `.github/workflows/ci.yml`, `prisma/seeds/guard.ts` | [System design](docs/start-here/01-system-design.md), [Data model](docs/start-here/02-data-model.md), [Testing](docs/start-here/07-testing.md), [deployment runbook](docs/deployment/01-deployment-runbook.md), [decision 0002](docs/decisions/0002-host-on-vercel-mumbai.md) |

A part marked "not built" has a model or a requirement but no working flow. Three subsystems are large enough to hold several independently complex parts: commerce (five subsystems that share one payment state machine), mentor-guided projects, and institutions. Read the linked page before assuming one row covers it.

Compared with the sibling Familiarise repository (28 subsystems in six areas): Elluminar has no scheduling, booking, chat, video calling, support desk, collaborators or referrals, which belong to Familiarise, and has authoring, assessment, projects and credentials, which Familiarise does not.

Vendors belong to the subsystem that depends on them:

- **Authentication and onboarding:** better-auth, Google OAuth; Upstash Redis holds the rate-limit counters.
- **Checkout, payments and fulfilment; subscriptions; refunds:** Razorpay.
- **Email:** Resend.
- **Files and media:** Supabase Storage; Cloudflare Stream for video.
- **Observability:** Sentry.
- **Infrastructure, deployment and CI:** Vercel, functions in Mumbai (`bom1`); Supabase Postgres; GitHub Actions.

## Repo versus Notion

Every fact has one canonical home: this repository, or the owner's Notion workspace
("Elluminar"). Two tests decide it:

- **Repo test:** would an engineer or an agent need this to build, change or verify the system
  correctly? Then it belongs in the repo.
- **Notion test:** would a competitor gain from reading it, or is it a number or plan the owner
  can change without a code change? Then it belongs in Notion.

When both apply, split the fact: the mechanism goes in the repo, the value or the reasoning in
Notion. A repo doc writes `value kept in Notion (Elluminar / <page>)`, naming the page without
its outline number; Notion links the repo doc for the mechanism and holds no copies of repo
docs. Credentials go in neither. The rules for anyone editing `docs/` are in
[`docs/AGENTS.md`](docs/AGENTS.md).

| Topic | Repo | Notion |
|---|---|---|
| Product direction | What Elluminar is, who pays, the horizons and their exit gates, what is explicitly not being built, the boundary with Familiarise | Strategic why: positioning, which competitor a choice counters, go-to-market |
| Product decisions | Rules that shape behaviour (refund policy, entitlement rules, who may publish) and technical decision records with alternatives | Business decisions and their rationale (Decision Log) |
| Pricing | The mechanism: how prices, commission, splits and coupons are applied and stored | The price ladder, split percentages, unit economics, price experiments |
| Compliance | Everything implemented: tax computation, invoice rules, anonymisation, retention | CA advice, entity structure, registrations, legal opinions |
| Numbers | Constants that are part of a rule (a 14-day refund window, a 30-minute order expiry) | Budgets, targets, KPIs, vendor spend |
| Vendors | Which vendor does what, and how to provision it | Vendor grades, contacts, contracts, account identifiers |
| Research | Cited public facts that justify a design, briefly | Competitor teardowns, competitor financials, leads |

One deliberate difference from the sibling Familiarise repository: product direction, including
horizons and exit gates, is kept here, because it decides what is and is not built
([decision 0013](docs/decisions/0013-docs-in-repo-confidential-in-notion.md)).

## Deployment

Hosted on Vercel only, with functions in Mumbai (`bom1`, set in [`vercel.ts`](vercel.ts)).

| Branch | Vercel environment | Address |
|---|---|---|
| `prod` | Production | the project's `vercel.app` address until a custom domain is set |
| `dev` | Preview (staging) | its branch URL |
| PRs | Preview | one branch URL per pull request |

No `main` branch: PRs target `dev`, releases merge `dev` → `prod`.

- **Practice on Hobby.** Hobby is for non-commercial use only, so the team moves to **Pro before the first sale**.
- **Sweeper cadence:** every 15 minutes on Hobby, every 10 on Pro (edit `vercel.ts` when upgrading).
- **One database per environment:** the dev Supabase project now, a separate production project at launch.
- **Search engines:** previews and every `*.vercel.app` address answer with `X-Robots-Tag: noindex`; the site becomes indexable on a custom domain.

Runbook: [`docs/deployment/01-deployment-runbook.md`](docs/deployment/01-deployment-runbook.md). Decision: [ADR 0002](docs/decisions/0002-host-on-vercel-mumbai.md).

## Stack

- **Next.js** (App Router, RSC, Server Actions via next-safe-action) on **Vercel**
- **Supabase** Postgres (Supavisor pooling) + Storage, **Prisma 7** (one schema file, `@prisma/adapter-pg`)
- **better-auth** — email/password, Google, admin, 2FA. Organisations, memberships and invitations are our own tables; there is no SSO and there are no teams ([ADR 0015](docs/decisions/0015-organization-and-typed-membership.md))
- **Zod 4** everywhere (env, actions, forms, entitlements)
- **Razorpay** (orders + subscriptions + refunds) behind a provider interface; Dodo Payments post-MVP
- **Cloudflare Stream** for uploaded video, behind `src/lib/video` ([ADR 0032](docs/decisions/0032-uploaded-video.md)); without its keys lessons use pasted links. Live classes are on Google Meet, Zoom or Teams
- **Sentry** (@sentry/nextjs) — error capture, structured logs, traces, session replay (with consent), cron check-ins
- Tailwind v4 + shadcn/ui, Resend (plain-text email)

## Development

This repo uses **pnpm only** (enforced via `packageManager`). `pnpm-workspace.yaml`
is pnpm's build-script allowlist (sharp/prisma/@sentry/cli postinstalls) — not an
npm artifact and not a monorepo marker.

```bash
pnpm install
cp .env.example .env        # fill values (local Postgres works out of the box)
createdb elluminar_dev        # if using local Postgres
pnpm db:deploy              # apply migrations; a database from before 0_init was folded must be created again (ADR 0035)
pnpm db:seed                # reference data + demo data (local databases only)
pnpm dev
```

`pnpm dev` is for a person on their own machine; coding agents never start it or the build (see [`AGENTS.md`](AGENTS.md), rule 3).

Quality gates: `pnpm typecheck && pnpm lint && pnpm test` locally; CI also runs the build. `pnpm db:seed` refuses a non-local database unless `SEED_ALLOW_REMOTE_TARGET` names it as `user@host:port/database`, and seeds a remote database with reference data only unless `SEED_SCOPE=demo` is set (`prisma/seeds/guard.ts`).

## Environment variables

Create `.env` from [`.env.example`](.env.example) and never commit `.env` or any secret. `.env.example` is the single place where every variable is described, in groups that match the subsections below. `src/env.ts` validates them at start-up; only the database URLs and the auth secret are required, and a missing provider degrades with a clear message.

Each environment gets its own database: the dev Supabase project now, and a separate production project at launch. Previews, `dev` included, always point at the dev project. Account names, project identifiers and where each production secret is stored are kept in Notion (Elluminar / Access & Accounts Register).

### Database and Supabase

- **`DATABASE_URL` and `DIRECT_URL`** (secret, required): both from the Supabase dashboard's connection settings. `DATABASE_URL` is the Supavisor transaction pooler on port 6543, used by the app at runtime. `DIRECT_URL` is the session connection on port 5432, used by the Prisma CLI and migrations; `prisma migrate deploy` needs a session, so it must never point at 6543.
- **`DATABASE_CA_CERT`:** optional; the certificate authority of the database, as PEM text. Remote connections always use TLS; with this set the server is verified as well (`src/lib/db-pool-config.ts`).
- **`NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`:** the project URL is public. The service-role key is a server-only secret that bypasses row-level security and is used for Storage only; it must never get a `NEXT_PUBLIC_` prefix. [Supabase says](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys) it deprecates the `anon` and `service_role` keys in early 2027: use a secret key (`sb_secret_…`) here. Uploads with a secret key are untested.
- **`NEXT_PUBLIC_SUPABASE_ANON_KEY`:** declared but not needed. The application does not use Supabase's Data API, and that API is closed (see [Security](docs/start-here/06-security.md)). Leave it unset.

### Authentication (better-auth and Google)

- **`BETTER_AUTH_SECRET`** (secret, required): generate with `openssl rand -base64 32`, and use a different value per environment. Rotating it signs every user out.
- **`NEXT_PUBLIC_APP_URL`:** the canonical origin. Auth callbacks, emailed links and the sitemap are built from it, so it must match the origin the deploy is served on.
- **`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`:** from a Google Cloud OAuth client. The Google button works only when both are set, and the redirect URI must be `<origin>/api/auth/callback/google`. The id is public; the secret is not.

### Payments (Razorpay)

- **`RAZORPAY_KEY_ID`, `NEXT_PUBLIC_RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`:** from the Razorpay dashboard. Use the test pair (`rzp_test_`) everywhere until launch and the live pair at launch. The two key-id variables hold the same value; the secret never gets a `NEXT_PUBLIC_` prefix. Subscription plan ids are cached per mode, so switching to live keys creates new plans.
- **`RAZORPAY_WEBHOOK_SECRET`** (secret): you choose it when you create the webhook in the dashboard; the dashboard and the deploy must hold the same value. Without it every webhook is refused.
- **`RAZORPAY_WEBHOOK_SECRET_PREVIOUS`:** set only while rotating the webhook secret, to the old value, so events signed with either are accepted. Remove it afterwards.

### Email (Resend)

- **`RESEND_API_KEY`** (secret) **and `EMAIL_FROM`:** from the Resend dashboard, with a verified sending domain. On a deploy with no key, sending fails loudly; nothing is written to the log in its place. Under `pnpm dev` with no key, mail is printed to the console.
- **`EMAIL_DELIVERY_MODE` and `EMAIL_ALLOWLIST`:** the delivery guard. `live` delivers to anyone and is the default on the production deploy only. `allowlist` is the default everywhere else and delivers only to the addresses or `@domain` entries in `EMAIL_ALLOWLIST`, because preview databases can hold real addresses. `log` delivers nothing. Never set `live` on a preview.

### Messages in the browser (Web Push)

- **`WEB_PUSH_PUBLIC_KEY` and `WEB_PUSH_PRIVATE_KEY`** (secret)**:** optional, both or none. Without them the feature is hidden. Production only. How to make them: [Deployment runbook](docs/deployment/01-deployment-runbook.md), section 4a.

### Uploaded video (Cloudflare Stream)

- **`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_STREAM_API_TOKEN`** (secret)**, `CLOUDFLARE_STREAM_CUSTOMER_CODE`, `CLOUDFLARE_STREAM_SIGNING_KEY_ID` and `CLOUDFLARE_STREAM_SIGNING_KEY`** (secret)**:** optional, all or none. Until all five are set, uploading is hidden and lessons play pasted links. The signing key makes the playback addresses.
- **`CLOUDFLARE_STREAM_WEBHOOK_SECRET`** (secret): optional. Without it the webhook refuses every request, and the 15-minute sweep notices finished videos. Steps: [Deployment runbook](docs/deployment/01-deployment-runbook.md), section 3.

### Observability (Sentry)

- **`NEXT_PUBLIC_SENTRY_DSN`:** from the Sentry project settings; public. Unset means nothing is reported. Reporting is on only on a Vercel production or preview deployment (`src/lib/sentry-env.ts`), so a DSN in a local `.env` is harmless.
- **`SENTRY_TRACES_SAMPLE_RATE`:** optional; the fraction of requests traced.
- **`SENTRY_ORG` and `SENTRY_PROJECT`:** build-time only; the slugs of the Sentry organization and project that source maps are uploaded to. Without them the build skips the upload.
- **`SENTRY_AUTH_TOKEN`** (secret): build-time only, uploads source maps. It lives in the host's build environment or a gitignored `.env.sentry-build-plugin`, never in the runtime environment.
- **`NEXT_PUBLIC_SENTRY_FORCE_ENABLE`:** development escape hatch to report from a laptop. Needs the DSN as well.

### Infrastructure and jobs (Upstash and `CRON_SECRET`)

- **`CRON_SECRET`** (secret): generate with `openssl rand -hex 32`. It gates `/api/cron/maintenance` and `/api/cron/sweep`. Without it both refuse every call, and stuck refunds and failed webhook events are never recovered.
- **`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`:** from the Upstash console, REST API section. They hold the rate-limit counters for sign-in and for server actions. Without them, sign-in limits are per server instance and server actions are not limited at all.

### Set by the host or the build, not by you

- **`NEXT_PUBLIC_VERCEL_ENV`:** on Vercel, `next.config.ts` derives it from `VERCEL_ENV` (`src/lib/vercel-build-env.ts`), along with `NEXT_PUBLIC_APP_URL` when that is unset. It labels a deployment as production or preview. It is a label only and never widens access.
- **`NODE_ENV`:** set by Next.js.

### Seed and local development only

- **`SEED_SCOPE` and `SEED_ALLOW_REMOTE_TARGET`:** read only by `pnpm db:seed` (`prisma/seeds/guard.ts`). The seed refuses a non-local database unless `SEED_ALLOW_REMOTE_TARGET` equals its `user@host:port/database` (the host alone does not identify a Supabase project; the `postgres.<project-ref>` user does). `SEED_SCOPE=reference` loads reference data without the demo tenants and users; it is the default for a remote database, which gets demo data only with an explicit `SEED_SCOPE=demo`.
- **`DEV_DISABLE_AUTH` and `DEV_AUTH_EMAIL`:** impersonate a seeded user as an admin so the UI can be browsed without signing in. Refused when `NODE_ENV` is `production`. Never set them on a deploy.
- **`SKIP_ENV_VALIDATION`:** lets CI and tooling load the app without a full environment.

### Production vs local checklist

- [ ] `NEXT_PUBLIC_APP_URL` is the production origin, not `localhost`
- [ ] `BETTER_AUTH_SECRET` is unique to production
- [ ] `RESEND_API_KEY` is set and the sending domain is verified
- [ ] `CRON_SECRET` is set and the scheduled jobs are running
- [ ] `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set
- [ ] The Razorpay webhook is subscribed to the events in the [deployment runbook](docs/deployment/01-deployment-runbook.md), section 2
- [ ] Payment keys switched from test to live only at launch, with the company details filled in on `/admin/company` (`src/lib/company.ts`)
- [ ] `DEV_DISABLE_AUTH`, `EMAIL_DELIVERY_MODE=log` and `NEXT_PUBLIC_SENTRY_FORCE_ENABLE` are absent
- [ ] `EMAIL_ALLOWLIST` is set on the `dev` deploy and previews, and `EMAIL_DELIVERY_MODE` is not `live` there
- [ ] Production has its own database before any real user signs up ([decision 0003](docs/decisions/0003-database-and-data-api.md))
- [ ] No credential is committed to the repository

## Architecture notes

- **`old#N`** in docs and code comments is issue or pull request N of the previous, retired repository. The numbers start again in this one, so a plain `#N` always means this repository. (A few comments under `prisma/`, `src/lib/commerce/` and `src/lib/payments/` still write the old form.)
- **Money**: all amounts are `BigInt` minor units (paise); percentages are basis points.
- **Fulfillment links are reverse-only**: `Enrollment.orderItemId`, `ProjectRun.orderItemId`, etc. — one order item can fan out to several fulfillments.
- **Vendor boundaries**: no video-host/Razorpay types outside `src/lib/video` / `src/lib/payments`.
- **Webhooks are idempotent**: every provider event lands in `WebhookEvent` (unique per provider+eventRef) before processing.
- **The schema is frozen from the first real customer data.** Every change is a new migration folder; CI fails an edit to one already on `dev` ([decision 0020](docs/decisions/0020-merge-and-migration-rules.md)). See `prisma/schema.prisma` (one file) and [`docs/start-here/02-data-model.md`](docs/start-here/02-data-model.md).
- **Closed security findings** are listed in [`docs/start-here/06-security.md`](docs/start-here/06-security.md).
- **Tests**: `pnpm test` runs the unit project; `pnpm test:integration` needs a throwaway local Postgres 15 or later and runs in CI.
