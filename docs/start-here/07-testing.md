---
title: Testing
type: explanation
status: live
last-reviewed: 2026-12-26
---

# Testing

**Status:** describes `dev` after pull request old#93 (2026-11-11) and the hardening follow-ups
after it. Decision:
[ADR 0008](../decisions/0008-integration-tests-on-postgres.md).

## What exists

| Kind | Where | Runs in CI |
|---|---|---|
| Unit (Vitest project `unit`): about 300 cases | `tests/unit/`, `src/lib/money.test.ts` | Yes, in `verify` |
| Integration (Vitest project `integration`): 67 cases | `tests/integration/` | Yes, in `integration` |
| End-to-end (Playwright): 2 files | `tests/e2e/` | No |

Unit tests cover pure helpers (totals, coupon scope, money conversion, tenant access and status,
roles, unlock rules; the Sentry throttle, webhook body cap and bearer check, Razorpay payload
schema, refund 409 classification and plan-id cache key, provider timeout, webhook retry
schedule, email delivery rules, seed guard, client IP and rate-limit verdicts) and two
structural rules: every export of `src/actions/*.ts` is a guarded
action, and `src/lib/deploy-context.ts` exports nothing that could widen access.

Integration tests cover the rules that are properties of SQL statements, constraints and row
locks, so they run against a real database, not mocks.

## CI

`.github/workflows/ci.yml` runs on pull requests and on pushes to `dev` and `prod`:

- `schema-freeze`: fails a pull request that edits or deletes a migration already on its base,
  unless it carries the `schema-approved` label. A new migration folder passes. Applying it to a hosted
  database is a separate workflow, `.github/workflows/db-migrate.yml`, which waits for the owner.
- `verify`: Prisma validate → generate → docs drift check → typecheck → lint → unit tests → build.
- `integration`: a `postgres:17` service container (Postgres 15 or later is required for the
  `NULLS NOT DISTINCT` uniques) → create Supabase's `anon`, `authenticated` and `service_role`
  roles with its default grants, so the migration's revoke block runs → `prisma migrate deploy` → a drift check that the migrations
  produce exactly `prisma/schema.prisma` (`prisma migrate diff --exit-code`) →
  `pnpm test:integration`.

### Pull request screenshots

`.github/workflows/screenshots.yml` runs on a pull request that touches `src/app/`,
`src/components/`, `public/` or the screenshot scripts, once it is not a draft, and by hand. It
never runs on a push to `dev`. It builds the app against a seeded throwaway database and
photographs every page as each role (`scripts/ci/screenshots.ts`). One comment on the pull
request, updated in place, then shows the counts, the errored pages and the phone pages that
overflow sideways, pictures of each area's key pages and of pages whose `page.tsx` changed, and
links to the rest. Pictures are not compared with `dev`: the seeded data carries the current time
and there is no `dev` set to compare with. It is a report, not a gate: an errored page does not
fail the run.

The pictures live on the orphan branch `qa-screenshots`: always one commit, one folder per open
pull request. A closed pull request's folder is dropped at the next run, and its pictures then stop
loading. The job that writes the branch and the comment gets the write token, runs only for pull
requests from this repository (a fork gets the run and its artifacts, no comment) and runs the
base branch's `scripts/ci/pr-screenshots.mts`, so a change to that file takes effect after merge.

## Local

An agent runs `pnpm typecheck && pnpm lint && pnpm test` (`test` is the unit project only) and
`pnpm docs:check`. The build, the dev server, Playwright and the integration tests are not run
locally: the integration tests need a throwaway Postgres 15 or later, and their setup refuses to
start unless the database host is `localhost`, because they truncate every table. For agents,
`.claude/settings.json` denies those commands outright, along with `prisma migrate dev`,
`prisma migrate reset`, `prisma db push` and the seed. A user interface change is checked on the
pull request's screenshots and its deploy preview (the `qa-preview` agent in `.claude/agents/`), not
on a local server.

## How the integration harness works

- Tests run serially and truncate between cases (`tests/integration/setup.ts`).
  Append-only tables refuse `TRUNCATE`, so the reset skips triggers for its own transaction, which
  needs a Postgres superuser. The CI service container's user is one.
- Server actions are imported and called directly. The real guards and action clients run.
- Mocked: `@/lib/auth` (so `getSession` returns the acting user), `next/headers`, `next/cache`,
  `next/navigation`, `@sentry/nextjs`, `@/lib/email`. Upstash is not configured in CI, so rate
  limits let every call through.
- Razorpay is replaced by an in-memory `PaymentProvider`
  (`tests/integration/support/fake-provider.ts`) that signs with test secrets (a current and a
  previous webhook secret), so signature checks are real. It can be told to time out, refuse,
  answer either refund 409, or miss a refund on lookup.
- Webhook tests build a request and call the route's handler.

## What the integration tests prove

- **Payments** (`checkout.test.ts`): fulfilment follows the provider order, not a caller's order
  id; a genuine signature for someone else's order, a forged signature and an amount mismatch
  are refused; webhook and browser racing produce one invoice and one enrolment; a redelivered
  event changes nothing; a capture on an expired order still fulfils; a second capture on a
  settled order is recorded as an orphan; a cohort seat can be bought; draft and
  suspended-seller items are dropped.
- **Free orders and the coupon box** (`free-checkout.test.ts`): an order for zero calls no provider and writes
  no payment, ledger entry or invoice; repeat clicks and two tabs enrol once; nothing with a price can be
  completed that way; two people after the last seat or the last coupon use, one gets it; the preview matches
  checkout, reserves nothing and does not reveal other codes.
- **Refunds** (`refunds.test.ts`): two approvals reach the provider once; a provider timeout is
  finished by the sweeper; a refusal reverses nothing; the `refund.processed` webhook completes
  a half-done refund; an event for another payment settles nothing; one live refund per item;
  a 409 "still in progress" stays pending; a 409 "already processed" fails the refund unless a
  refund for it exists, which is adopted; the sweeper adopts a refund the provider already holds.
- **Stopping a project** (`project-refund.test.ts`): everything back before the kickoff, half after it and
  nothing after the first review; a mentor's absence reopens the full refund until a kickoff is held, a
  student's gives one free call and changes nothing; double clicks, a replayed webhook, a timeout, a refusal, a
  late bank failure, a retry by staff, a payment after we gave up and a lost dispute leave the ledger, the order and the credit note at exactly half.
- **Webhooks and cron** (`webhooks.test.ts`): an event signed with the previous secret is
  processed and a foreign signature is refused, recorded nowhere and reported once; a signed
  payload of the wrong shape, or not JSON, is SKIPPED with its reason and answered 2xx; an
  oversized body gets 413; the sweeper retries a due event and counts the attempt, waits out the
  backoff, alerts once at the attempt limit and then stops; the cron bearer must match exactly.
- **State and authorisation gaps** (`state-gaps.test.ts`): learner actions follow the
  page's enrolment rule (completed works, lapsed does not); drip-locked lessons and quizzes are
  refused; a quiz passed after a refund writes no progress; an attempt is graded once; a late
  checkpoint review cannot move a passed project, scores are bounded by the criterion, and a
  non-mentor gets the not-found answer; licence payments and seat enrolment respect licence
  state and programme; removed posts and closed threads cannot take an accepted answer; a live
  course is not pulled back into review; quizzes and assignments attach to their own lesson type.
- **Quiz attempts and progress** (`quiz-attempts.test.ts`): a timed attempt is graded once on the
  answers saved, takes none after its time, and two tabs open only one; a rewatch or an added
  lesson lowers no progress; an empty quiz cannot be submitted or published.
- **Tenancy** (`tenancy.test.ts`): each course-authoring action refuses another tenant's child
  id and changes nothing; a non-member gets the same answer as a missing tenant; a suspended
  tenant can do nothing; an applicant may draft but not mint coupons; a tenant coupon never
  discounts another tenant's line.
- **Age and terms** (`age-confirmation.test.ts`): sign-up through the real better-auth configuration
  records nothing until the emailed code is typed, then both acceptances; a no stores nothing; the
  gate holds an account without a record.
- **Files** (`uploads.test.ts`): a learner's submission, a course resource and a server-written
  report are accepted by the database and end linked and READY; a storage fault leaves no READY row.
  Only the calls to storage are faked. A row that the database refuses is invisible to a unit test
  with a mocked database, so every new writer to a table with a CHECK needs a case here.
- **Plain invoices** (`plain-invoices.test.ts`): while the supplier is not registered for GST, an order, a
  subscription charge and a licence payment each get one invoice and no tax reaches the order, the ledger,
  the invoice or the credit note; GST cannot be half switched on; an order priced before the switch is not
  invoiced; numbers restart each financial year without gaps, also under concurrency; only the buyer, or the
  buying organisation's owners and admins, can open one; staff are told near the registration limit.
- **Disputes and payouts** (`disputes.test.ts`): events that repeat, come late or come first; the hold on
  refunds and payouts; a loss reversed once, also after the seller was paid; a refund asked for, unsent or
  already sent when the dispute arrives; partial, unknown, subscription and licence payments; what staff can
  record about a closed dispute; a mandate cancelled after a failure; a sale paid out on its 45th day and not
  its 44th, and a transfer recorded after its sale went on hold or was lost.
- **Project steps and reviews** (`project-steps.test.ts`): parallel hand-ins, a new mentor and extra reviews
  never spend more than a run has, and one is always left for the final marking; a self-check opens no review
  and pays no fee; a failed marking needs staff and new work before it is marked again; an edit takes the
  project off sale and changes nothing for a student who started; weights must be exactly 100 percent; a sale
  of the platform's own project, its refund and its lost dispute balance without a seller.
- **Final marking, public page and appeals** (`final-verdict.test.ts`): a missing or foreign score is refused
  and the result is computed; a pass and its credential come together, once; the public view holds nothing
  private and follows the student's and the mentor's choices; an appeal is asked once, decided by staff, marked
  by a different mentor and paid once.
- **Due dates** (`due-dates.test.ts`): the extension and time from staff are added once by two clicks; a late review
  moves the due date once, and never for a day that a vacancy or a missed kickoff gave back; no FAIL is given
  while a review waits; days on hold for a refund are given back; each reminder is sent once and stops when its reason is gone.
- **Schema** (`schema.test.ts`): every `public` table has row-level security; one payment
  row per provider order; concurrent payouts cannot overdraw.

Not yet covered: subscriptions, the full project and mentor flows (only the checkpoint review
is), and email delivery as configured on a deploy (its rules are unit-tested).

**Standard for a fix:** a test that fails without it.

## Not decided

Whether Playwright runs in CI (issue old#65 asks for it; the unmerged auth pull request old#79
removes it). It belongs with the frontend pass.
