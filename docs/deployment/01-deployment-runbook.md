---
title: Deployment runbook
type: how-to
status: live
last-reviewed: 2026-12-27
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
2. **Disable the Data API before anything else**: Integrations → Data API → turn **Enable Data API** off
   (nothing uses it).
3. Environment variables:
   - `DATABASE_URL`: Supavisor **transaction** pooler, port **6543** (runtime). No `?pgbouncer=true`
     is needed: `src/lib/db.ts` connects through `@prisma/adapter-pg`, which sends unnamed prepared
     statements that a transaction pooler accepts.
   - `DIRECT_URL`: Supavisor **session** pooler, port **5432** (Prisma CLI, migrations and the seed).
   - `DATABASE_CA_CERT`: the certificate from Project Settings → Database → SSL Configuration, as
     PEM text. Without it runtime connections are encrypted but the server is not verified.
   - `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (Storage only).
     [Supabase says](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys) it
     deprecates the `anon` and `service_role` keys in early 2027: put a secret key (`sb_secret_…`) in
     this variable. Uploads with a secret key are untested.

   Then set the server-side time limits on the role, in the SQL editor. The transaction pooler
   does not pass on limits that the application asks for, and
   [Supabase sets them per role](https://supabase.com/docs/guides/database/postgres/timeouts):

   ```sql
   alter role postgres set statement_timeout = '30s';
   alter role postgres set idle_in_transaction_session_timeout = '30s';
   ```

   Migrations use the same role; one that needs longer starts with `set statement_timeout = 0;`.
4. Apply the schema with the "DB migrate" workflow (section 13), not from a laptop. The baseline needs
   no extension. Never use `prisma migrate dev`, `prisma migrate reset` or `prisma db push`.
5. Confirm the lock-down. The baseline enables row-level security on every `public` table with no
   policies, and revokes table, sequence and function privileges from `anon`, `authenticated` and
   `service_role` (and function execution from `PUBLIC`), so the Data API can read and write
   nothing. Check that the Supabase security advisor shows no "RLS disabled in public" or "function
   search path mutable" finding ("RLS enabled, no policy" on every table is the intended state). Do
   not add `FORCE ROW LEVEL SECURITY`: the application connects as the table owner and has no
   policies. Background: [Security](../start-here/06-security.md).
6. Seed **reference data only**, once. The owner, or a developer for them, runs it from a terminal
   with a checkout of this repository (their computer, or a GitHub Codespace, untested). No workflow
   does it, and payments fail until it has run. Reference data is platform settings, categories,
   plans, feature flags, the default certificate template and the platform organization.
   `pnpm db:seed` refuses any database that is not on `localhost` unless
   `SEED_ALLOW_REMOTE_TARGET` names it as `user@host:port/database`, the identity printed in the
   refusal. The host alone is not enough, because every project in the region shares the pooler
   host. A remote database gets reference data unless `SEED_SCOPE=demo` is set explicitly; never set
   it here. The commercial `SEED_*` values (two commissions and eight mentor fees, listed in
   `prisma/seeds/commercial.ts`) are required. A practice database takes made-up ones; for production
   they come from Notion (Elluminar / Business Model & Pricing). Set the
   six `SEED_SELLER_*` company details before the first sale: without them sales go through but no
   invoice is issued, and none is issued later. Leave `SEED_SELLER_GSTIN` and `SEED_SELLER_SAC_CODE`
   empty until the company is registered for GST; setting them switches tax on
   ([Invoices and GST](../start-here/04-commerce-and-ledger.md#invoices-and-gst)). A later seed without
   them does not switch it off. The bank account for proformas is not seeded: staff enter it at `/admin/company`
   at least a day
   before the first college contract, because no proforma goes out for 24 hours after a change.

   ```bash
   SEED_SCOPE=reference \
   SEED_ALLOW_REMOTE_TARGET=postgres.<project-ref>@<pooler-host>:5432/postgres \
   pnpm db:seed
   ```

   The pooler host differs between projects: copy the `SEED_ALLOW_REMOTE_TARGET` line that the
   refusal prints.

   `NODE_ENV=production` forces reference data whatever `SEED_SCOPE` says. The rules are in
   `prisma/seeds/guard.ts`.
7. Create Storage buckets: `public-assets` (public), `uploads`, `submissions`, `certificates`
   (private). Then give them their limits, in the SQL editor or in the settings of each bucket. An upload address of the
   storage API says nothing about type and size, so for a file that is never saved these are the only limits:

   ```sql
   update storage.buckets set file_size_limit = 2097152, allowed_mime_types = array['image/jpeg', 'image/png']
     where id = 'public-assets';
   update storage.buckets set file_size_limit = 26214400 where id in ('uploads', 'submissions');
   select id, public, file_size_limit, allowed_mime_types from storage.buckets;
   ```

   The last line has to show four buckets, of which only `public-assets` is public.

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
4. Live payments are refused until every company detail is filled in on `/admin/company`
   (`livePaymentProblem` in `src/lib/company.ts`). Razorpay also asks for links to About us, Contact us,
   Pricing, Terms, Privacy and Refund policy: `/about`, `/contact`, `/pricing`, `/terms`, `/privacy`,
   `/refund-policy`, and `/delivery` for its shipping policy.
5. Before live payments, find out with Razorpay in test mode: does a payment's `amount_refunded` include
   refunds that are still pending, does it fall after a refund failed, and does the payment's list of refunds
   show a failed one as `failed`? The check before a refund is sent (`providerRefundedMore` in
   `src/lib/commerce/refunds.ts`) adds up that list, pending ones included and failed ones not.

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

If the sale is in a prepared payout, `/admin/payouts` says so. If the money has not left the bank, cancel that payout and
prepare it again. If it has, enter its reference as usual, so that it is not paid twice.

## 3. Uploaded video (Cloudflare Stream)

Optional. Without the keys, uploading is hidden and lessons play pasted links. Nothing here has been tried with a real
account yet, so do it on the practice site first. Live classes need nothing: they use a Google Meet, Zoom or Microsoft Teams link
(`src/lib/meeting-link.ts`).

1. **Account.** Open Stream in the Cloudflare dashboard and buy the smallest storage. Storage is prepaid: when it is full,
   uploads stop and nothing else does. Minutes watched are billed afterwards **without a limit of their own**, so set a
   billing notification for the account as well, and the two numbers on `/admin/company` ("Uploaded video").
2. `CLOUDFLARE_ACCOUNT_ID`: on the account's overview page.
3. `CLOUDFLARE_STREAM_API_TOKEN`: an account API token with **Stream: Edit** and **Account Analytics: Read**, and nothing
   else. Without the second the warning about minutes fails, and the daily job reports that step.
4. `CLOUDFLARE_STREAM_CUSTOMER_CODE`: on the Stream page; the part after `customer-`.
5. The key that signs playback addresses. It is shown once:

   ```bash
   curl -X POST -H "Authorization: Bearer $TOKEN" \
     "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT/stream/keys"
   ```

   `id` → `CLOUDFLARE_STREAM_SIGNING_KEY_ID`, `jwk` → `CLOUDFLARE_STREAM_SIGNING_KEY`, both exactly as given.
6. The webhook. An account has **one** address, so give it to production; other deployments notice finished videos when
   the editor is open.

   ```bash
   curl -X PUT -H "Authorization: Bearer $TOKEN" \
     "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT/stream/webhook" \
     --data '{"notificationUrl":"https://<site>/api/webhooks/video"}'
   ```

   `secret` → `CLOUDFLARE_STREAM_WEBHOOK_SECRET`.
7. Deploy, then try with a real file: upload a video over 200 MB, reload the page half-way and choose the same file, wait until it is
   ready, watch it as a student on a phone and a computer, turn captions on, replace it, remove it, and check
   that the Stream page is empty again. Copy the playback address of the network tab into a private window after
   it has ended: it must fail.

**Production and practice need separate Cloudflare accounts**, or a mistake in one deletes or bills the other's videos.

**A video stays "being prepared".** Look at it on the Stream page. The sweep asks every 15 minutes, and an upload that never arrived is
removed after a day.

**A signing key has leaked.** Make a new one (step 5), set both variables, deploy, then delete the old key with
`DELETE .../stream/keys/<id>`. Addresses made with it stop at once, and players fetch new ones.

**Recordings of classes** have a switch at `/admin/flags` (`class-recordings`), which is off. Turn it on only after the owner has
approved the text in `src/lib/consent/notices.ts` and the privacy page names the video host.

**Another host.** Implement `VideoHost` (`src/lib/video/host.ts`), add a value to `VideoProvider`, choose it in
`src/lib/video/index.ts` and add its addresses to `next.config.ts`. Videos remember their host, so both must stay
configured until the old ones are moved.

## 3a. Stream (chat)

Not required. Without the two keys there is no chat anywhere. How it works: [Chat](../start-here/08-chat.md).

**Before you switch it on:** the privacy page and the notice for students must name the chat service.

1. **Account.** Sign up at getstream.io. A team of fewer than five people with less than 10,000 US dollars of monthly income can apply for the free Maker account.
2. **One app for each environment**: "practice" and "production". Never share one: messages, people and the webhook would mix. For
   the data region choose Mumbai if the form offers it. The region cannot be changed later.
3. **Keys.** Copy the app's API key and secret into the hosting settings of that environment, as `STREAM_API_KEY` and
   `STREAM_API_SECRET`. Set `STREAM_MONTHLY_USER_LIMIT` to the number of monthly users of the plan. Deploy again. Leave previews without keys.
4. **Set up.** Sign in as staff, open `/admin/chats` and press **Set up and turn on**. It locks what a new account leaves open,
   makes our two kinds of chat and enters the webhook. Nothing has to be filled in at the service.
5. **Check.** `NEXT_PUBLIC_APP_URL` must be the public address, because the service sends its events there. Write a message
   between a test student and a test mentor. It must appear for both, and in `/admin/chats` after you report it.
6. **Moderation.** Look at `/admin/chats` when staff get the notice "A chat was reported".

| What you see | What to do |
|---|---|
| Set-up fails | The error is in Sentry. Usually a wrong key, or a key of another app |
| Chats open, but staff see no messages in a report | Events don't arrive. Check the address in step 5, then press **Set up again** |
| "The chat can't be reached" for everybody | Look at the service's status page. Nothing is lost: the sweep catches up |
| Notice "Chat is close to its monthly limit" | Raise the plan, then change `STREAM_MONTHLY_USER_LIMIT` |
| Chat has to stop now | Switch off the flag `chat` on `/admin/flags`. The pages go at once. A tab that is already open gets no new token, so it stops within about an hour |
| The secret leaked | Make a new one at the service, change it in the hosting settings, deploy, set up again |

## 4. Resend (email)

`RESEND_API_KEY` and a verified sending domain → `EMAIL_FROM`. On a deploy without a key, a
message that should go out throws and is reported to Sentry; its body is never logged.

`EMAIL_DELIVERY_MODE` decides who receives mail (`src/lib/email/delivery-guard.ts`):

| Context | Set | Effect |
|---|---|---|
| Production deploy, live | nothing (defaults to `live`) | Mail goes to everyone |
| Production deploy, while it uses the practice database | `EMAIL_DELIVERY_MODE=allowlist` and `EMAIL_ALLOWLIST` | Mail goes only to those; remove both at launch |
| Previews, `dev` included | `EMAIL_ALLOWLIST`, e.g. your own address or `@yourdomain` | Mail goes only to those; the rest is held. Seeded and test accounts may hold real addresses, so never set `live` here |
| A preview where no mail should leave | `EMAIL_DELIVERY_MODE=log` | Recipient and subject logged, nothing sent |
| Your machine | nothing | With no key, mail is logged with its body (the links); with a key, the allowlist applies |

**A larger email plan.** `EMAIL_DAILY_LIMIT` is how many emails the plan sends in a day. Leave it out on the free plan: it is 100
then. After a change of the plan at Resend, set it and deploy again. Every share grows with it
([Async and reliability](../start-here/05-async-and-reliability.md), "Limits of reminder email"). A plan with a monthly number and
no daily one: divide it by 31. A value that is no whole number, or below 20, is refused when the site starts (`src/env.ts`). Staff get the notice
"Daily email limit reached" when it is too low.

## 4a. Messages in the browser

Not required. Without the two keys nobody sees the feature. No account anywhere is needed and it costs nothing. How it works:
[Async and reliability](../start-here/05-async-and-reliability.md), "Messages in the browser".

**Before you switch it on:** the privacy page must name it (draft in [Legal wording to review](../product/legal-wording-review.md)).

1. **Make the pair**, once for each environment, on your own machine:

   ```bash
   pnpm exec web-push generate-vapid-keys
   ```

2. **Enter it** in the hosting settings, for Production only: the public key as `WEB_PUSH_PUBLIC_KEY`, the private one as
   `WEB_PUSH_PRIVATE_KEY`, marked as sensitive. Never in git, a chat or an issue. Leave previews without keys: their database can hold real
   people. `NEXT_PUBLIC_APP_URL` must be the public https address. Deploy.
3. **Try it** on a computer with Chrome and with Firefox, an Android phone, and an iPhone with the site on its home screen: allow, cause a notice
   from a second account, wait for the next sweep, click, then sign out and cause another. The last one must not come.

| What you see | What to do |
|---|---|
| "The push service refused a message" in Sentry, for everybody | The pair is wrong or was changed. See the next line |
| The private key leaked, or the pair was changed | Make a new pair, enter both, deploy. Every permission belongs to the old pair, so the owner deletes all rows of `browser_subscriptions`. People press the button once more |
| It has to stop now | Remove both keys and deploy |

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
2. Create the branch `prod` from `dev` if it does not exist. Import the repository and add no
   variables yet. A project's first deployment is a production one, whatever the branch; without
   `DIRECT_URL` it should fail at install and publish nothing (untested). Then Settings → Environments
   → Production: set the branch to `prod`.

   The Node.js version comes from `engines` in `package.json` (22.x), which overrides the project
   setting. `packageManager` pins pnpm, but
   [Vercel picks pnpm from the lockfile](https://vercel.com/docs/package-managers) unless Corepack is
   on (`ENABLE_EXPERIMENTAL_COREPACK=1`): check the version in the first build log (untested).
3. Settings → Environment Variables: keep "Automatically expose System Environment Variables" on.
   The environment name, preview URLs, trusted origins and client-IP lookup depend on it. Then add
   the variables from sections 1 to 5 and 9, scoped as follows:

   | Variable | Production | Preview |
   |---|---|---|
   | `NEXT_PUBLIC_APP_URL` | the public address | **leave unset**; each preview uses its own branch URL |
   | `DATABASE_URL`, `DIRECT_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | dev project while practising; the production project at launch | dev project, always |
   | `BETTER_AUTH_SECRET` | its own value | a different value |
   | `CRON_SECRET` | set, to run the jobs | leave unset |
   | `EMAIL_DELIVERY_MODE` | `allowlist` while practising; unset at launch | unset, or `log` (section 4) |
   | `EMAIL_DAILY_LIMIT` | what the email plan sends in a day; unset is 100 | unset |
   | `EMAIL_ALLOWLIST` | your test addresses while practising; unset at launch | your own addresses |
   | `RAZORPAY_*` | test keys until launch | test keys only |
   | `CLOUDFLARE_*` | its own account | the practice account, without the webhook secret |
   | everything else | set | set |

   A preview without `DATABASE_URL`, `DIRECT_URL` and `BETTER_AUTH_SECRET` fails to build (untested).

4. Settings → Deployment Protection: keep Vercel Authentication on for previews. Reviewers need
   access to the team or a shareable link.
5. Settings → Security: **Git Fork Protection must stay on** (it is the default). Anyone can open a pull
   request from a fork of a public repository, and a deployment of it would run their code with the preview's environment variables. **Never authorise a deployment of a fork**, not even to
   look at it: read the diff, then push the change to a branch of this repository yourself.
6. On Pro, set a spend budget (Billing → Spend Management): each preview build is billed.
7. Google sign-in does not work on a preview address, because Google accepts no wildcard redirect
   URI. Use email and password there.

A build of `dev` or `prod` stops with "BUILD STOPPED" while its database is behind the code
(section 13). The site that is already up stays up.

Every push to a branch then builds a preview, and Vercel comments the link on the pull request
(`src/lib/vercel-build-env.ts`). Previews apply the same authorisation as production, so review
dashboards with seeded accounts, one per role.

## 7. Scheduled jobs

Vercel Schedules calls `/api/cron/maintenance` daily and `/api/cron/sweep` every 15 minutes (10 on
Pro), with `GET` and `Authorization: Bearer $CRON_SECRET`. Schedules are active on production and
inactive on previews. Without `CRON_SECRET` both routes answer 401, and stuck refunds and failed
webhook events are never recovered. After setting it, redeploy and check that `/api/cron/sweep`
shows 200 in the Vercel logs. A run has 300 seconds, which the plan must allow for a function. The answer names steps that ran out
of time (`cutShort`) and steps that failed or did not end (`failedSteps`).

## 8. Launch

1. Move the team to Pro and change the sweep to `*/10 * * * *`.
2. Create the production Supabase project (section 1), fill it with the workflow (section 13), and
   point Production at it. Remove `EMAIL_DELIVERY_MODE` and `EMAIL_ALLOWLIST` from Production.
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
jobs report to Sentry cron monitors, `daily-maintenance` and `money-sweep`. Sentry includes
[one monitor](https://docs.sentry.io/pricing/quotas/manage-cron-monitors/) and more need a
pay-as-you-go budget, so on the free plan expect one job to go unmonitored (untested). When the sweep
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

### Block an account

`/admin/accounts`: find the account by its email address or id, read what still runs in it, choose the reason, and block it.
The person is signed out everywhere, leaves all chats and gets an email with the reason. Nothing ends or is refunded by
itself, so go through the list on the page afterwards. The same page opens the account again.

A page or a file that was opened before can stay open until its own address ends: a video six hours at most, a file ten
minutes. An account of our own team can't be blocked there: first take the role away with SQL (`update users set role = 'USER' where
email = '<them>'`), then block it.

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
- Settings → Rules → Rulesets → New branch ruleset: enforcement **Active**, target `dev` and `prod`.
  Tick **Restrict deletions**, **Block force pushes**, **Require a pull request before merging** and
  **Require status checks to pass** with `verify`, `integration`, `secret-scan`, `schema-freeze` and
  `browser` (untested).
- Actions in `.github/workflows/` are pinned to a full commit SHA with the version in a comment.
  Keep it so when updating one.

## 13. Database changes

A merge never changes a hosted database. It starts the "DB migrate" run
(`.github/workflows/db-migrate.yml`), which waits for the owner. Why:
[ADR 0020](../decisions/0020-merge-and-migration-rules.md).

What happens after a merge that adds a migration:

1. Vercel starts a build and stops it with "BUILD STOPPED. The database is waiting for…". This is
   expected. The site that is already up stays up.
2. GitHub emails the owner that "DB migrate" waits for a review. Open the run and read the summary: it
   lists the migrations to be applied.
3. Press **Review deployments**, tick the environment, press **Approve and deploy**. Press **Reject** if
   anything looks wrong; nothing has changed.
4. When the run is green, it asks Vercel to build again, and the new site goes live.

One run per database goes at a time, and an unanswered one holds back the next. Reject it if it is
out of date. A merge without a migration ends in seconds and asks nothing.

### Connect a database

Do this for practice now, with the first value of each pair, and again for production at launch.

| | Practice | Production |
|---|---|---|
| Branch | `dev` | `prod` |
| GitHub environment | `database-dev` | `database-prod` |
| Repository variable | `DATABASE_PROJECT_REF_DEV` | `DATABASE_PROJECT_REF_PROD` |

1. In Supabase, finish steps 1 to 3 of section 1, including the two `alter role` time limits.
2. In Supabase, press **Connect** at the top and copy the **Session pooler** address: it has
   `pooler.supabase.com` and port `5432`. The "Direct connection" address does not work, because GitHub's
   machines have no IPv6. Put the database password in place of `[YOUR-PASSWORD]`. A password of only
   letters and digits avoids encoding problems.
3. In GitHub, Settings → Environments → **New environment**. Type the environment name from the table and
   press **Configure environment**. Then:
   - Tick **Required reviewers**, add yourself. Leave **Prevent self-review** off, or you cannot approve
     a run you started. Untick **Allow administrators to bypass configured protection rules**. Press
     **Save protection rules**.
   - Under **Deployment branches and tags** choose **Selected branches and tags**, press **Add deployment
     branch or tag rule**, type the branch from the table, press **Add rule**.
   - Under **Environment secrets** add `DIRECT_URL`: the address from step 2.
   - Once the Vercel project exists: in Vercel, Settings → Git → **Deploy Hooks**, create one for the same
     branch. Add its address here as the environment secret `VERCEL_DEPLOY_HOOK_URL`. It works like a
     password. Until then, redeploy in Vercel by hand after a run.
     The hook builds one branch. While `prod` uses the practice database, the `dev` hook does not
     rebuild `prod`: approve the run before releasing, or redeploy `prod` by hand afterwards.
4. Never add `DIRECT_URL` under Settings → Secrets and variables → Actions → **Repository secrets**.
   GitHub would hand it to an environment that lacks its own. The run checks for this and refuses.
5. Last, because it switches the workflow on: Settings → Secrets and variables → Actions →
   **Variables** → **New repository variable**. Use the name from the table; the value is the project
   reference, the 20 characters after `postgres.` in the address. It is not a secret.
6. First run: Actions → **DB migrate** → **Run workflow** → choose the branch → **Run workflow**. The
   summary lists every migration, `0_init` first. Approve it.
7. When it is green, continue with step 5 of section 1.

Start a run by hand the same way whenever a database was replaced by a new, empty one. If you reset the
database password, change `DIRECT_URL` here and both addresses in Vercel.

### When a migration fails

The run is red at "Apply migrations". There is no hurry: Vercel does not put the new code live, and
the current site keeps running on the old code. A red run at an earlier step changed nothing; its
message says what to correct.

A failed migration can be **half applied**. Postgres keeps the statements before the failing one unless
the file is one transaction (`BEGIN;` … `COMMIT;`). Prisma records the failure and refuses every later run
until a person has resolved it.

1. Open the run and copy the error under "Apply migrations". The log is public. If the error shows
   someone's data, delete the log (the run's **…** menu → **Delete all logs**) after copying it.
2. In the Supabase SQL editor, run this. It only reads:

   ```sql
   select migration_name, started_at, finished_at, rolled_back_at, logs
   from _prisma_migrations order by started_at desc limit 5;
   ```

   The failed one has no `finished_at` and no `rolled_back_at`.
3. Give both to a developer or an agent session. They compare the migration file with the database and
   propose one of these; you approve the exact SQL before anyone runs it:
   - **Undo, then try again.** Undo by hand what was applied, then run
     `pnpm exec prisma migrate resolve --rolled-back <name>`. If existing data caused the failure, correct
     the data and leave the file alone. If only a change to the file can help, stop: a merged
     migration is not edited ([ADR 0020](../decisions/0020-merge-and-migration-rules.md)), so an exception
     is your decision, and never possible once another database has applied it.
   - **Finish it.** Run the remaining statements by hand, then
     `pnpm exec prisma migrate resolve --applied <name>`.
4. Start "DB migrate" by hand and approve it.

**Going back to an older version of the site.** A version from before `20270126000000_quiet_hours` knows neither quiet hours nor
summaries. Before going back, run on the database `update outbox_emails set status = 'EXPIRED' where summary_id in (select id from outbox_emails
where kind = 'daily-summary' and status = 'PENDING') or (kind = 'daily-summary' and status = 'PENDING')`, or an email can come twice. After coming back, delete the rows of
`notice_settings` whose person was erased meanwhile.

A practice database without anything worth keeping has a simpler way: create a new Supabase project and
connect it as above.

Never:

- press **Re-run** hoping it passes, or **Cancel** a run that is applying migrations;
- mark a migration as applied or rolled back without comparing it with the database first;
- edit `_prisma_migrations` by hand;
- run `prisma db push`, `prisma migrate reset` or `prisma migrate dev` on a hosted database;
- edit or delete a migration that was applied;
- remove the required reviewer or the build check to get a release out.

Sources: [Prisma, failed migrations](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/patching-and-hotfixing#failed-migration),
[GitHub, environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments),
[Vercel, deploy hooks](https://vercel.com/docs/deploy-hooks),
[Supabase, connection addresses](https://supabase.com/docs/guides/database/connecting-to-postgres).

## 13a. Personal data

**Switching on `/account/data`.** The owner approves the words in `src/lib/privacy/words.ts` and the new text of the privacy page, which
says that there is no such tool yet. Publish that page, then turn on `privacy-requests` at `/admin/flags`.

**A copy for somebody who can't sign in**, for example because the account is blocked. Open the request from their complaint, then
press **Send the link** at `/admin/privacy`. Check first who is asking, best by an email to the address of the account that they
answer. It needs the same switch. If it has ended unused, send another one.

**Switching on portfolios.** The owner approves the words under "Portfolio" in the
[legal wording](../product/legal-wording-review.md). Put its three sentences on the privacy page, take "Planned:" off the portfolio line in
`src/components/marketing/pricing-section.tsx`, and publish both. Then turn on `portfolio` at `/admin/flags`.

**After a restore from a backup**, erasures that happened after the backup was made are undone by it. Before the site opens again:

1. In the database that was replaced, or in its newest copy, list them:
   `select user_id, remove_certificates, erased_at from privacy_requests where kind = 'ERASE' and erased_at > '<time of the backup>'`.
   If that database is lost, use the last emails "Your account is erased" in the email provider's log.
2. For each, find the request in the restored database. If it is there and not finished, the next daily run does it again. If it is
   missing, insert one with the same account, `starts_at` in the past and a new deadline.
3. Start the daily job by hand and look at `/admin/privacy`: nothing of these may be left open.

**An erasure stays open and says that a supplier is not finished.** Sentry has the reason (area `privacy`). The chat service without its
keys can't delete anybody, so put them back.

## Known boundaries

- Payouts are prepared by the app and sent by hand at the bank (#57). Prepare first, then pay exactly that amount. A paid
  transfer that the bank returns later cannot be undone in the app.
- Invoices are a page to print or save as a PDF. A college's state is asked for, a student's at checkout is
  not, so GST must not be switched on yet (issue #24).
- No certificate PDFs; the `/verify` page is the credential.
- No data export or erasure tooling (issue #51).
