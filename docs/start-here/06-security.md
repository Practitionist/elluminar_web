---
title: Security
type: explanation
status: partial
last-reviewed: 2026-12-26
---

# Security

**Status:** as of 2026-11-11, after pull request old#93 and the hardening follow-ups after it, plus
the schema-rewrite pull request where marked. This page records trust boundaries, what is still
open, and what was found and closed.

## Trust boundaries

| Boundary | Trust nothing from | Proof required |
|---|---|---|
| Browser → page or server action | ids, slugs, amounts, roles in the request | Session from better-auth; membership and role from the database; ownership predicate on every id ([Tenancy and authorisation](03-tenancy-and-authorisation.md)) |
| Browser → payment confirmation | the order id, the claim "I paid" | Signature over provider references, then the provider's own record of the amount ([Commerce and ledger](04-commerce-and-ledger.md)) |
| Vendor → webhook | the body, including `notes` we set ourselves | Body capped at 256 KB; HMAC of the raw body with the webhook secret (Razorpay: current or previous); payload validated against a schema; ids resolved from our rows |
| Scheduler → cron route | the caller | Bearer `CRON_SECRET`, compared in constant time |
| Internet → database | everything | No path except through the application |

Server actions are public endpoints: anyone can post to one without loading its page.
Authorisation on a page or layout does not protect the action behind it.

## Rate limits

`rateLimit(policy)` in `src/lib/safe-action.ts` is middleware on the action clients; each
limited action names its policy (`src/lib/rate-limit.ts`, a sliding window in Upstash Redis).
Limited today: creating and confirming a checkout, starting and confirming a subscription,
requesting a refund, adding to the cart, creating a coupon, presigning an upload, posting in a
discussion, and applying as a creator or an organisation. The limits are set to stop scripted
abuse and should never be felt by a person.

Auth endpoints have their own limiter inside better-auth, configured in `src/lib/auth/index.ts`
and counted in the same Redis (`src/lib/auth/rate-limit-storage.ts`).

- **Who is counted.** A signed-in caller by user id. A signed-out caller by the client IP that
  the host vouches for, never `x-forwarded-for` as the client sent it: on Vercel
  `x-vercel-forwarded-for` (Vercel overwrites forwarding headers and says it does so to prevent
  spoofing); on Netlify `x-nf-client-connection-ip`, the header Netlify staff describe as the
  one they guarantee. Anywhere else there is no trusted IP. A signed-out caller with no trusted
  IP is not limited, rather than sharing one bucket with every other such caller. Of the limited
  actions only adding to the cart is open to signed-out callers.
- **Failure.** Without Upstash (local development) nothing is limited. A Redis error, or a round
  trip over 800 ms, lets the call through and is reported through the Sentry throttle. A rate
  limit is abuse protection, not authorisation, so it fails open.
- **Failure on auth endpoints.** Neither open nor closed: when Redis is missing, over 800 ms or
  refusing commands, each server instance counts in its own memory with the same limits. Nobody
  is locked out, and guessing at a password or a two-factor code is never unlimited.

## What leaves the application

- **Sentry** (`src/lib/sentry-privacy.ts`). No cookies, bodies, query strings, database values,
  local variables or inferred user details are collected, and only three harmless request
  headers. The SDK treats an unset option as "collect", so all are stated. Invitation, reset and
  verification tokens are removed from the URLs in every event, span and log. We attach the user
  id ourselves.
- **Session replay** starts only once the visitor chooses "Accept all", with text and inputs
  masked and media blocked. Withdrawing the choice stops it and drops the part not yet sent. It
  never records a page whose address is a credential
  (`src/lib/observability/consented-replay.ts`).
- **Email.** Plain text is escaped in the HTML part and subjects are single-line
  (`src/lib/email/index.ts`). Names of people and organisations may not contain links, angle
  brackets or hidden characters (`src/lib/names.ts`), because they reach people who do not know
  the sender.
- **Files.** An upload becomes usable only after storage reports the announced size and type
  (`completeMediaUpload` in `src/lib/storage.ts`); a mismatch is deleted. PDFs and common images
  open in the browser, and every other type is sent as a download.
- **Database.** Every connection that is not to this machine uses TLS. The server's certificate
  is verified only when `DATABASE_CA_CERT` is set.

## Closed after pull request old#93 (hardening follow-ups)

| Finding | How it is held closed |
|---|---|
| `pnpm db:seed` would write demo data into whatever database `DIRECT_URL` named | `prisma/seeds/guard.ts` refuses a non-local database unless `SEED_ALLOW_REMOTE_TARGET` names its `user@host:port/database` exactly (Supabase projects share a pooler host and differ only in the `postgres.<project-ref>` user); a remote database gets `SEED_SCOPE=reference` unless `SEED_SCOPE=demo` is explicit, and `NODE_ENV=production` forces reference data; `tests/unit/seed-guard.test.ts` |
| With `RESEND_API_KEY` unset, password-reset and verification links were written to the server log, and previews could mail any user in the shared database | `src/lib/email/delivery-guard.ts`: a deploy without a key throws and reports instead of logging; bodies are logged only under `next dev`; outside the production deploy mail goes only to `EMAIL_ALLOWLIST`; `tests/unit/email-delivery-guard.test.ts` |
| Server actions had no rate limit | Rate limits, above; `tests/unit/rate-limit.test.ts` |
| The Razorpay webhook had no rotation window for its secret, and its payload was cast | `RAZORPAY_WEBHOOK_SECRET_PREVIOUS`; `razorpayEventSchema`; `tests/integration/webhooks.test.ts` |
| Webhook bodies were read whole before the signature check | `readBodyCapped`, 256 KB, both webhook routes |
| The cron bearer check was a plain string comparison | `bearerMatches` in `src/lib/http-guards.ts`, both cron routes |
| A bad signature or a failing job sent one Sentry event each, so an anonymous caller could drain the quota | [Async and reliability](05-async-and-reliability.md), "Error reporting budget" |

The seed never set passwords: it creates demo tenants and users (on reserved `.test`
addresses) without credentials. An earlier version of this page said otherwise.

## Closed on 2026-11-11 (pull request old#93)

| Finding | How it is held closed |
|---|---|
| Payment replay across orders; amount never checked | Order resolved from the verified provider order ref; amount confirmed; `tests/integration/checkout.test.ts` |
| Cross-tenant writes through unbound child ids | Ownership predicate in each statement; ESLint rule; `tests/integration/tenancy.test.ts` |
| Suspended tenants kept access | `tenantStatusDenial`; unit and integration tests |
| Preview and `dev` deployments unlocked every dashboard for any signed-in user | Bypass deleted; a unit test fails if `src/lib/deploy-context.ts` exports anything that could widen access |
| Double refunds; refunds stranded mid-way | Compare-and-swap, idempotent provider call, sweeper; `tests/integration/refunds.test.ts` |
| Fermion webhook unauthenticated when its secret was unset | Route refuses every request without a secret |
| Sentry example page and API route deployed without authentication | Deleted |
| Webhook signature comparison could throw on a multibyte input | Byte lengths compared before `timingSafeEqual` (Razorpay and Fermion) |
| Helpers exported from a `"use server"` file were callable endpoints | Moved to `src/lib/commerce/cart.ts`; `tests/unit/actions-are-actions.test.ts` |

## Not security, but a legal exposure

The landing page used to render invented testimonials, statistics, a mentor wall and success
stories (named people, employers, salary jumps, review counts). None is rendered since pull
request old#93, the component files have since been deleted, and none may return until bound to
real, consented data (issue old#37).

## Secrets

- Secrets live in the hosting provider's environment settings and in a local `.env`, both
  outside git. `.env*`, `.mcp.json` and `opencode.json` are gitignored and have no history.
- `.env.example` lists every variable with empty values.
- No secret belongs in Notion, an issue, a pull request or a document. The Notion "Access &
  Accounts Register" lists accounts and where their secrets are stored, never the values.

## Personal data

- The schema is built for anonymising a user rather than deleting them (`User.anonymizedAt` today; `User.erasedAt` and `pseudonymousId` in the schema-rewrite pull request), so
  invoices and ledger entries survive for the statutory retention period. **Nothing implements
  it yet:** no action or job sets that column. Until it exists, erasure and export requests are
  handled by hand, as the privacy page says (issue old#24).
- The audit log is permanent, so it holds no names, addresses or phone numbers. The IP address and
  browser behind an audited request are in `AuditRequestContext`, which the daily job empties after
  90 days (`src/lib/audit.ts`).
- Consent is recorded by `src/lib/consent`: the exact notice text per version (`NoticeVersion`) and
  each person's answers (`ConsentRecord`), neither of which can be changed. Consent to being
  recorded is given per live session, and no screen asks for that yet. The 18+ confirmation and the
  acceptance of the terms and privacy notice are recorded at sign-up or at the one-time gate
  ([Tenancy and authorisation](03-tenancy-and-authorisation.md)); the words shown are in
  `src/lib/consent/notices.ts`.
- India's Digital Personal Data Protection Rules were notified in November 2025. The main
  obligations (notice, security safeguards, breach intimation, erasure, data-principal rights)
  apply from about 13 May 2027. Export and erasure tooling is issue old#24. The policy register
  is kept in Notion (Elluminar / Legal, Tax & Compliance).
## Environments

Production, staging and previews share one database today. Before launch: a separate
production database and environment variables scoped per environment
([ADR 0003](../decisions/0003-database-and-data-api.md)). Production is seeded with
`SEED_SCOPE=reference` only ([Deployment runbook](../deployment/01-deployment-runbook.md)).
