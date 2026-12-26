---
title: Deployment runbook
type: how-to
status: live
last-reviewed: 2026-12-26
---

# Deployment runbook

**Status:** Vercel is the only host ([ADR 0002](../decisions/0002-host-on-vercel-mumbai.md)).
No Vercel project serves traffic yet; section 6 sets one up.

Branches: there is no `main`. `prod` is production, `dev` is staging, pull requests get
previews. Releases merge `dev` → `prod`.

Account names, project identifiers and where each secret is stored are kept in Notion
(Elluminar / Access & Accounts Register). No secret belongs in this file.

## 1. Supabase (database and storage)

A new, empty project with the squashed `0_init` baseline, as decided in
[ADR 0017](../decisions/0017-new-supabase-project.md). Each environment gets its own database: this
dev project serves previews, local runs and the practice deployment, so it must never hold real
data. At launch, repeat these steps for a separate production project.

1. Create a project in `ap-south-1` (Mumbai). Note the project ref: the database user is
   `postgres.<project-ref>`.
2. **Disable the Data API before anything else**: Settings → API → switch it off (nothing uses it).
3. Environment variables:
   - `DATABASE_URL`: Supavisor **transaction** pooler, port **6543** (runtime). No `?pgbouncer=true`
     is needed: `src/lib/db.ts` connects through `@prisma/adapter-pg`, which sends unnamed prepared
     statements that a transaction pooler accepts.
   - `DIRECT_URL`: Supavisor **session** pooler, port **5432** (Prisma CLI, migrations and the seed).
   - `DATABASE_CA_CERT`: the certificate from Project Settings → Database → SSL Configuration, as
     PEM text. Without it runtime connections are encrypted but the server is not verified.
   - `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (Storage only).

   Then set the server-side time limits on the role, in the SQL editor. The transaction pooler
   does not pass on limits that the application asks for, and
   [Supabase sets them per role](https://supabase.com/docs/guides/database/postgres/timeouts):

   ```sql
   alter role postgres set statement_timeout = '30s';
   alter role postgres set idle_in_transaction_session_timeout = '30s';
   ```

   Migrations use the same role; one that needs longer starts with `set statement_timeout = 0;`.
4. Apply the schema with `pnpm db:deploy` (`prisma migrate deploy`). The baseline needs no
   extension. Never use `prisma migrate dev`, `prisma migrate reset` or `prisma db push`.
5. Confirm the lock-down. The baseline enables row-level security on every `public` table with no
   policies, and revokes table, sequence and function privileges from `anon`, `authenticated` and
   `service_role` (and function execution from `PUBLIC`), so the Data API can read and write
   nothing. Check that the Supabase security advisor shows no "RLS disabled in public" or "function
   search path mutable" finding ("RLS enabled, no policy" on every table is the intended state). Do
   not add `FORCE ROW LEVEL SECURITY`: the application connects as the table owner and has no
   policies. Background: [Security](../start-here/06-security.md).
6. Seed **reference data only**: platform settings, categories, plans, feature flags, the default
   certificate template and the platform organization. `pnpm db:seed` refuses any database that is not on `localhost` unless
   `SEED_ALLOW_REMOTE_TARGET` names it as `user@host:port/database`, the identity printed in the
   refusal. The host alone is not enough, because every project in the region shares the pooler
   host. A remote database gets reference data unless `SEED_SCOPE=demo` is set explicitly; never set
   it here. The commercial `SEED_*` values (two commissions and eight mentor fees, listed in
   `prisma/seeds/commercial.ts`) come from Notion (Elluminar / Business Model & Pricing). Set the
   six `SEED_SELLER_*` company details before the first sale: without them sales go through but no
   invoice is issued, and none is issued later. Leave `SEED_SELLER_GSTIN` and `SEED_SELLER_SAC_CODE`
   empty until the company is registered for GST; setting them switches tax on
   ([Invoices and GST](../start-here/04-commerce-and-ledger.md#invoices-and-gst)). A later seed without
   them does not switch it off.

   ```bash
   SEED_SCOPE=reference \
   SEED_ALLOW_REMOTE_TARGET=postgres.<project-ref>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres \
   pnpm db:seed
   ```

   `NODE_ENV=production` forces reference data whatever `SEED_SCOPE` says. The rules are in
   `prisma/seeds/guard.ts`.
7. Create Storage buckets: `public-assets` (public), `uploads`, `submissions`, `certificates`
   (private).

## 2. Razorpay

1. API keys (test mode first): `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
   `NEXT_PUBLIC_RAZORPAY_KEY_ID`.
2. Webhook: `https://<site>/api/webhooks/razorpay`, secret → `RAZORPAY_WEBHOOK_SECRET`.
   To rotate it: copy the current value to `RAZORPAY_WEBHOOK_SECRET_PREVIOUS`, set the new one
   as `RAZORPAY_WEBHOOK_SECRET`, deploy, change the secret in the Razorpay dashboard, then remove
   `RAZORPAY_WEBHOOK_SECRET_PREVIOUS` once deliveries show 2xx.
   Events: `order.paid`, `payment.captured`,
   `payment.failed`, `refund.processed`,
   `refund.failed`, `subscription.activated`, `subscription.charged`, `subscription.halted`,
   `subscription.paused`, `subscription.resumed`, `subscription.cancelled`,
   `subscription.completed`, `payment.dispute.created`, `payment.dispute.under_review`,
   `payment.dispute.action_required`, `payment.dispute.won`, `payment.dispute.lost`,
   `payment.dispute.closed`.
3. Subscriptions must be enabled on the account. Plan ids are created on first subscribe and
   stored as `PlanProviderRef` rows, one per plan, provider and mode (TEST or LIVE read from the key id
   prefix), so switching to live keys provisions fresh live-mode plans. A changed price gets a new plan
   by itself.
4. Live keys need the legal entity details in `src/lib/brand.ts` to be real (issue old#37).

### When a payment is disputed

Staff get a notification at once, with the amount, the reason and the date to reply by, and a daily
reminder in the last three days. Disputes are listed at `/admin/disputes`. Refunds of that payment and the
seller's payout for it are held by themselves.

1. **Decide before the date.** Without a reply the bank decides without our side.
2. **To contest it**, open the dispute in the Razorpay dashboard and send evidence there: the invoice, the
   learner's progress or reviews, the refund policy and any messages. The status becomes "with the bank".
3. **To accept it**, accept it in the Razorpay dashboard. Do not also refund it, or the customer may be paid
   twice. The exception is a dispute in the `fraud` phase, where Razorpay asks the merchant to make the
   refund: make it in the Razorpay dashboard, for the whole amount, because the app does not refund a
   disputed payment. Razorpay then closes the dispute; continue with step 6.
4. **Won**: nothing to do; the hold ends.
5. **Lost**: usually nothing to do; the sale is reversed, access ends, the credit note is issued and the
   seller's share comes out of later payouts. If it was a membership, check the next day that `/admin/disputes`
   no longer shows its mandate; if it does, cancel the mandate in the Razorpay dashboard.
6. **Closed**, or "A dispute needs a person": refunds and the payout stay on hold until you record what
   happened. Razorpay does not say whether a closed dispute ended with a refund. On `/admin/disputes` press
   **Settle**, compare what it shows with the payment in the Razorpay dashboard, and choose:
   - *The customer did not get this money back*: the hold ends and the sale stands.
   - *The customer got all of it back*: the sale is reversed for good. This cannot be undone.

   Write how you know. If neither can be chosen, for example when only a part went back, the payment stays on
   hold until a developer corrects the books. Never edit the ledger by hand.

If a payout was sent before the sale went on hold but is not recorded yet, record it on `/admin/payouts` with
"I have already sent this money", so that it is not paid twice.

## 3. Fermion (parked)

Not required. Without `FERMION_API_KEY` lessons play external video URLs and labs show a
placeholder. A live session then needs an external meeting link typed in when it is scheduled:
if that field is left blank the session is created with no way to join, and the learner sees no
join button (issue old#53). If the webhook is ever configured, set
`FERMION_WEBHOOK_SECRET`; see [ADR 0011](../decisions/0011-fermion-parked.md).

## 4. Resend (email)

`RESEND_API_KEY` and a verified sending domain → `EMAIL_FROM`. On a deploy without a key, a
message that should go out throws and is reported to Sentry; its body is never logged.

`EMAIL_DELIVERY_MODE` decides who receives mail (`src/lib/email/delivery-guard.ts`):

| Context | Set | Effect |
|---|---|---|
| Production deploy | nothing (defaults to `live`) | Mail goes to everyone |
| Previews, `dev` included | `EMAIL_ALLOWLIST`, e.g. your own address or `@yourdomain` | Mail goes only to those; the rest is held. Seeded and test accounts may hold real addresses, so never set `live` here |
| A preview where no mail should leave | `EMAIL_DELIVERY_MODE=log` | Recipient and subject logged, nothing sent |
| Your machine | nothing | With no key, mail is logged with its body (the links); with a key, the allowlist applies |

## 5. better-auth

- `BETTER_AUTH_SECRET`: `openssl rand -base64 32`. It also encrypts the authenticator secrets: after
  changing it, reset two-factor for every staff account (section 10).
- `NEXT_PUBLIC_APP_URL`: canonical site URL
- Google sign-in (optional): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; redirect URI
  `https://<site>/api/auth/callback/google`
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`: shared store for the auth rate limits
  and the server-action rate limits (`src/lib/rate-limit.ts`). Without them, server actions are
  not rate limited at all and Sentry receives a warning at most hourly per instance.

## 6. Vercel

`vercel.ts` sets the Mumbai region (`bom1`) and the two schedules. The rest are project settings.

1. **Practise on Hobby; move to Pro before the first sale.** Hobby does not allow commercial use,
   cannot connect a private repository owned by a GitHub organisation, and runs a schedule at most
   every 15 minutes. On Pro, set the sweep in `vercel.ts` to `*/10 * * * *`.
2. Import the repository, but **do not deploy yet**: a project's first deployment is a production
   one, whatever the branch. Settings → Environments → Production: set the branch to `prod`.
   Settings → General: Node.js 22.x.
3. Settings → Environment Variables: keep "Automatically expose System Environment Variables" on.
   The environment name, preview URLs, trusted origins and client-IP lookup depend on it. Then add
   the variables from sections 1 to 5 and 9, scoped as follows:

   | Variable | Production | Preview |
   |---|---|---|
   | `NEXT_PUBLIC_APP_URL` | the public address | **leave unset**; each preview uses its own branch URL |
   | `DATABASE_URL`, `DIRECT_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | dev project while practising; the production project at launch | dev project, always |
   | `BETTER_AUTH_SECRET` | its own value | a different value |
   | `CRON_SECRET` | set, to run the jobs | leave unset |
   | `EMAIL_ALLOWLIST` | leave unset | your own addresses |
   | `RAZORPAY_*` | test keys until launch | test keys only |
   | everything else | set | set |

4. Settings → Deployment Protection: keep Vercel Authentication on for previews. Reviewers need
   access to the team or a shareable link.
5. Settings → Security: **Git Fork Protection must stay on** (it is the default). Anyone can open a pull
   request from a fork of a public repository, and a deployment of it would run their code with the preview's environment variables. **Never authorise a deployment of a fork**, not even to
   look at it: read the diff, then push the change to a branch of this repository yourself.
6. On Pro, set a spend budget (Billing → Spend Management): each preview build is billed.
7. Google sign-in does not work on a preview address, because Google accepts no wildcard redirect
   URI. Use email and password there.

Every push to a branch then builds a preview, and Vercel comments the link on the pull request
(`src/lib/vercel-build-env.ts`). Previews apply the same authorisation as production, so review
dashboards with seeded accounts, one per role.

## 7. Scheduled jobs

Vercel Schedules calls `/api/cron/maintenance` daily and `/api/cron/sweep` every 15 minutes (10 on
Pro), with `GET` and `Authorization: Bearer $CRON_SECRET`. Schedules are active on production and
inactive on previews. Without `CRON_SECRET` both routes answer 401, and stuck refunds and failed
webhook events are never recovered. After setting it, redeploy and check that `/api/cron/sweep`
shows 200 in the Vercel logs.

## 8. Launch

1. Move the team to Pro and change the sweep to `*/10 * * * *`.
2. Create the production Supabase project (section 1) and point Production at it.
3. Add the custom domain, set `NEXT_PUBLIC_APP_URL` to it and redeploy. The value is fixed at
   build time.
4. Update the addresses registered elsewhere: the Razorpay webhook URL and the Google redirect
   URI. Send a test payment and look for a 2xx delivery.

`X-Robots-Tag: noindex` is sent by previews and by every `*.vercel.app` address
(`next.config.ts`). A custom domain on Production is indexable without further change.

## 9. Sentry

`NEXT_PUBLIC_SENTRY_DSN` (public), `SENTRY_TRACES_SAMPLE_RATE`, and three build-time variables that
upload source maps: `SENTRY_ORG`, `SENTRY_PROJECT` (the slugs) and `SENTRY_AUTH_TOKEN` (secret). If
one of the three is missing the build still succeeds, without source maps. Reporting is on only on a Vercel production or preview deployment
(`src/lib/sentry-env.ts`). Both scheduled
jobs report to Sentry cron monitors, `daily-maintenance` and `money-sweep`; the free plan
includes one, so enable the second in Sentry or the sweep's check-ins are dropped. When the sweep
moves to every 10 minutes, change `src/lib/observability/cron-monitor.ts` with `vercel.ts`.

## 10. First run

1. Sign up with the admin email, verify, then promote it with the SQL below. Use it for every new staff
   account: it also ends the account's sessions and removes any earlier two-factor set-up, so
   nobody who was already in the account becomes staff with it.

   ```sql
   begin;
   update users set role = 'ADMIN', two_factor_enabled = false where email = '<you>';
   delete from two_factors where user_id = (select id from users where email = '<you>');
   delete from sessions where user_id = (select id from users where email = '<you>');
   commit;
   ```

2. Sign in and open `/admin`. It asks you to set two-factor up: scan the code with an authenticator
   app, type one code, and keep the backup codes away from the phone. Promote a second admin
   too, so that one lost phone does not close the staff pages.
3. `/admin`: approve tenants, vet mentors, moderate the first courses and projects.
4. `/admin/flags`: toggle launch gates.

### A staff member lost the phone and the backup codes

Only the owner does this, in the database, also when the only admin is the owner. There is no
other way in, on purpose.

1. Be sure who is asking: see them or call a number you already have. An email or a chat message
   is not enough, because this is what someone who took over the account would send.
2. Run this. It leaves an audit row, ends every session and removes the old authenticator:

   ```sql
   begin;
   insert into audit_logs (id, actor_kind, action, entity_type, entity_id)
     select gen_random_uuid(), 'SYSTEM', 'user.two_factor.reset_by_owner', 'User', id
     from users where email = '<them>';
   delete from two_factors where user_id = (select id from users where email = '<them>');
   update users set two_factor_enabled = false where email = '<them>';
   delete from sessions where user_id = (select id from users where email = '<them>');
   commit;
   ```

3. They sign in and set two-factor up again at once. Until they do, the password or the Google account
   alone is enough to set it up, so stay with them until it is done.

## 11. Verification

- `/api/health` answers 200 (point an uptime check at it; 503 means the database did not answer).
- CI green on the commit being released (typecheck, lint, tests, build).
- Razorpay **test mode** golden path: cart → checkout → test card → enrolment in `/learn`,
  ledger rows in `/studio/<slug>/earnings`, and an invoice that opens from `/learn/orders` and shows no tax.
- Refund: request from `/learn/orders` → approve in `/admin/refunds` → status, credit note,
  ledger reversal.
- Subscription: subscribe with a test mandate → library access; cancel → access holds to
  period end.
- Razorpay dashboard shows 2xx for `/api/webhooks/razorpay`.
- Supabase security advisor shows no "RLS disabled" finding.
- `/api/cron/sweep` answers 200 with the bearer secret and 401 without it.
- On a preview, signing up with an address outside `EMAIL_ALLOWLIST` sends nothing (the log
  shows `[email:held]` with the domain only).
- Refund: approving twice in two tabs refunds once.

## 12. GitHub repository settings

Check these before the repository becomes public, and again after any transfer or rename:

- Settings → Actions → General → "Approval for running fork pull request workflows from
  contributors": **Require approval for all external contributors** (all outside contributors, not
  only first-time ones). Read a workflow change in the diff before approving a run.
- Settings → Actions → General → Workflow permissions: read-only.
- Settings → Advanced Security: private vulnerability reporting on, which is the button that
  [`SECURITY.md`](../../SECURITY.md) sends people to; secret scanning and push protection on.
- Actions in `.github/workflows/` are pinned to a full commit SHA with the version in a comment.
  Keep it so when updating one.

## Known boundaries

- Payouts are recorded by hand (issue old#14).
- Invoices are a page to print or save as a PDF. No screen asks the buyer for their state, so GST must
  not be switched on yet (issue #24).
- No certificate PDFs; the `/verify` page is the credential (issue old#6).
- No data export or erasure tooling (issue old#24).
