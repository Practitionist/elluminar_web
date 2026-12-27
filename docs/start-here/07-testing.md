---
title: Testing
type: explanation
status: live
last-reviewed: 2026-12-27
---

# Testing

**Status:** describes `dev` after pull request old#93 (2026-11-11) and the hardening follow-ups
after it. Decision:
[ADR 0008](../decisions/0008-integration-tests-on-postgres.md).

## What exists

| Kind | Where | Runs in CI |
|---|---|---|
| Unit (Vitest project `unit`): about 300 cases | `tests/unit/`, `src/lib/money.test.ts` | Yes, in `verify` |
| Integration (Vitest project `integration`), with two rehearsals of the whole business | `tests/integration/` | Yes, in `integration` |
| Browser (Playwright): a few screens | `tests/e2e/` | Yes, in `browser` |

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

- `browser`: the built app with a seeded throwaway database and Chromium, then `pnpm e2e`. The set-up is
  `.github/actions/demo-app/action.yml`, which the screenshots use too. It has a read-only token and no
  secrets, so it runs the same for a fork. A test that had to be tried again leaves a trace for 3 days.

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
- A page can be rendered to HTML and read as text (`tests/support/render.ts`).

## The two rehearsals

`college-journey.test.ts`, `individual-journey.test.ts` and `capstone-journey.test.ts` go through the business once, as people would.
After the set-up (staff, a studio with things on sale) nothing is written to the database by hand: everyone
signs up through the real endpoints and acts through server actions, and the clock moves day by day with the
daily job and a sweep called through their routes. `tests/integration/support/journey.ts` holds these tools,
and `checkBooks`, which compares the ledger, the payments, the invoices and credit notes, and the mentor fees.

- **A college**: it gets a proforma, a corrected one, and an invoice for each of two payments, the second with income tax deducted; 25 lines of a roster with wrong, repeated and look-alike
  addresses; people accept, decline or never answer; ten projects with kickoffs, one missed by the mentor and
  one by the student; reviews, passes, fails and two appeals; someone leaves; the licence ends. At five moments
  the administrators' file and page are compared with what happened, and neither may show a fail, an appeal, a mark or a time.
- **An individual**: sign-up with the code and 18+, a free course, a coupon, a project to its public
  certificate; and four who stop: before the start, after it, after the first review, after a mentor's absence.

- **A Capstone** (`capstone-journey.test.ts`): two people from the purchase to the certificate, one whose mentor misses the
  first live defense and one who repeats a failed one. It switches these projects on for itself.

They run here and not in a browser because they need weeks to pass, a payment company that can be told what to
do, and exact amounts. The browser tests cover what this level cannot see: that the screens work.

## The browser tests

`tests/e2e/` covers the roster import, sign-up from an invitation, sign-up from a course with an invitation put off, the notice, the report download, joining a
free course, a coupon in the cart, a project's page and a certificate. `playwright.config.ts` points the vendors' own
address settings at `tests/e2e/support/stand-ins.ts`, which receives the email and stores the files, so the app
has no code for tests. They stop before "Checkout": the payment window is Razorpay's. Set-up may write a
session or a user to the local database; nothing else is written by hand.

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
- **Take-down, preview and later changes** (`take-down.test.ts`): what staff take off sale leaves the catalogue, carts and open
  checkouts and stays with who has it; it returns only by an approval of what staff read; a draft's page and lessons open for
  the right people only; edits at once make one row, and one made while staff mark it stays; a removed reply is gone for all.
- **Course editor** (`course-editor.test.ts`): a picture is on the page and in the catalogue at once and its old file is
  deleted; a studio can't touch another's; a description is formatted and harmless; a visitor opens a free preview and nothing
  else; leaving a free course ends only that access and keeps the progress. What a text can't do is in the unit test
  `formatted-text.test.ts`.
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
- **What has had its time** (`data-retention.test.ts`): payment messages lose their text and nothing else, but not while a refund, dispute
  or complaint is open; report files go from storage with their row, also after a failure; old notices go. Each job runs twice.
- **A copy and an erasure** (`privacy-requests.test.ts`): one person with a row almost everywhere gets a copy without a word of
  anybody else, is erased, and is then searched for in every text column of every table and in the stand-ins of the suppliers. A new
  text column is searched by itself. Also: stopping it, two runs at once, everything that holds it up, a supplier that is down, and
  the same address signing up again.
- **What staff do by themselves** (`staff-tools.test.ts`): a person is found four ways and every look is recorded; a certificate is taken back
  and given back, also around a refund and in a programme; a coupon that is stopped, also in the middle of a checkout; a mentor who is paused,
  refused, or gets another level; a payment message that is tried again or closed. For each: only an admin, never about themselves.
- **The end of a cohort** (`cohort-end.test.ts`): no seat is sold after the last day to join or the start, also when that comes
  while a checkout runs; a move and a cancelling tell everybody once; each buyer's money is asked for once, however often it
  runs; a payment that arrives after the cancelling goes back.
- **Blocking an account** (`block-account.test.ts`): the reason, the sessions, the chats, the email and the audit row; only an
  admin, never about themselves or the team; what still runs is listed and left alone.
- **Uploaded video** (`video.test.ts`, `class-recordings.test.ts`): a lesson gets a video only once the host says it is
  ready, and staff see each change; forged, repeated and unknown events; the studio's limit under two uploads at once; who can watch; what is
  deleted and what stays; recordings: the question before joining, only the cohort, hidden after a withdrawal, no check by somebody who did not see the newest no, deleted
  in time. The host is a stand-in (`tests/integration/support/fake-video-host.ts`); the real adapter is held to the answers in
  the host's documentation by `tests/unit/cloudflare-stream.test.ts`. No account has been tried yet.
- **Plain invoices** (`plain-invoices.test.ts`): while the supplier is not registered for GST, an order, a
  subscription charge and a licence payment each get one invoice and no tax reaches the order, the ledger,
  the invoice or the credit note; GST cannot be half switched on; an order priced before the switch is not
  invoiced; numbers restart each financial year without gaps, also under concurrency; only the buyer, or the
  buying organisation's owners and admins, can open one; staff are told near the registration limit.
- **Billing a college** (`contract-billing.test.ts`): a proforma is final, has one open version also when two people issue at
  once, and is read by staff and the college's owner and admins only; emails go once and never by themselves; nobody gets
  in before the contract starts; an early start needs a date, is reminded of and still takes its money after it ended; deducted
  tax is never cash; no payment without an invoice; a payment taken back leaves every account at zero; no proforma goes out
  for a day after our bank account changed.
- **What the ledger says** (`ledger-kinds.test.ts`): sales, a contract payment, a redemption, a refund and disputes under
  their own kinds give the payouts, earnings page and yearly turnover they gave as plain sales; the database refuses each
  kind without its links or with another's.
- **Free trials** (`free-trial.test.ts`): limits, one at a time, nothing billed, shown apart, told before the end, and the
  students moved to the contract that follows with their unfinished projects.
- **Disputes and payouts** (`disputes.test.ts`): events that repeat, come late or come first; the hold on
  refunds and payouts; a loss reversed once, also after the seller was paid; a refund asked for, unsent or
  already sent when the dispute arrives; partial, unknown, subscription and licence payments; what staff can
  record about a closed dispute; a mandate cancelled after a failure; a sale paid out on its 45th day and not
  its 44th, and a prepared transfer recorded after its sale went on hold or was lost.
- **Payout lines** (`payout-lines.test.ts`): a refund between preparing and paying lands in the next payout; two people at
  once get one payout; a failed one frees its entries; an older payout without lines is taken off the next; the database
  refuses a wrong sum, an entry in two payouts and a changed line.
- **One order per click** (`one-order.test.ts`): the same key, two tabs, and a first call to Razorpay that failed; a sold
  line that refuses a change; an old sale keeps its refund rule.
- **Nothing sold twice** (`late-capture.test.ts`): a payment that arrives after a second paid order for the same course, seat or
  project gives nothing and is returned once, also when two arrive at the same moment; any other late payment is honoured;
  a project can be bought again once its run is over.
- **Project steps and reviews** (`project-steps.test.ts`): parallel hand-ins, a new mentor and extra reviews
  never spend more than a run has, and one is always left for the final marking; a self-check opens no review
  and pays no fee; a failed marking needs staff and new work before it is marked again; an approved version
  stays on sale and unchanged while the next one is written and read, two approvals at once publish one, and the
  database refuses to change it or to mix versions; weights must be exactly 100 percent; a sale
  of the platform's own project, its refund and its lost dispute balance without a seller.
- **Final marking, public page and appeals** (`final-verdict.test.ts`): a missing or foreign score is refused
  and the result is computed; a pass and its credential come together, once; the public view holds nothing
  private and follows the student's and the mentor's choices; an appeal is asked once, decided by staff, marked
  by a different mentor and paid once.
- **Calls** (`call-records.test.ts`): each planned kickoff is a row, and the rows and the project's columns agree after every
  step; the database refuses a call that moves or a second planned one.
- **The live defense** (`defense.test.ts`): who plans, joins, reports and decides it; missed, failed, repeated, corrected, with
  a new mentor and after an appeal; two clicks pay one fee; what the database refuses.
- **Due dates** (`due-dates.test.ts`): the extension and time from staff are added once by two clicks; a late review
  moves the due date once, and never for a day that a vacancy or a missed kickoff gave back; no FAIL is given
  while a review waits; days on hold for a refund are given back; each reminder is sent once and stops when its reason is gone.
- **Quiet hours and the daily summary** (`quiet-hours.test.ts`): what waits and what does not, the wave at 08:00 inside the day's
  share, one summary by two jobs at once, none when it would be empty, and what happens when it fails. All other tests run
  without quiet hours, because CI runs at any time of day (`setup.ts`).
- **Nobody waits in silence** (`people-told.test.ts`): a refused refund with its reason, what waits for staff, the answers to studios
  and mentors, teachers, and a class that changes, each told once also when two people click at once.
- **Messages in the browser** (`browser-messages.test.ts`, with `support/fake-push.ts` for the push services): one device each, what
  ends it, once per message, limits, retries, quiet hours. `account.test.ts` signs out and changes the password through the real
  sign-in. No test sends a real message, so try one device of each kind by hand (runbook, section 4a).
- **Notices and choices** (`notice-choices.test.ts`): a switched-off reminder is not sent, also when it already waits; a
  receipt and a result arrive whatever the switches say; the link in an email changes one kind of one person, and a changed
  signature does nothing; an erased person gets nothing, and a banned one only news of payments and complaints; the number of unread notices.
- **Reviews** (`reviews.test.ts`): every way to have an item and what it allows; another person's proof refused by the database; the
  same text with one and five stars treated the same; the average with the fifth review and not the fourth; names and "Passed" only
  with a yes and when true; staff decide about what they saw; the studio answers once; the email comes once.
- **"Notify me"** (`notify-me.test.ts`): one message although two jobs run at once; a typed address gets only the question, once a
  day, and the same answer as any other; a no holds; another person's link or id confirms nothing; ten people for a free seat and
  ten more a day later; what is deleted and when.
- **Portfolio** (`portfolio.test.ts`): a hidden, a banned person's, an erased person's and an unknown page are one and the same 404;
  another person's, a revoked and a failed one's certificate refused, by the database too; what is never shown; search engines only
  when switched on; an address that was given up waits a year, also when two people act at once; a page that staff hid comes back only
  with a yes of staff, who are asked again only after a change; nothing is there while the switch is off.
- **Schema** (`schema.test.ts`): every `public` table has row-level security; one payment
  row per provider order.

Not yet covered: a purchase of a subscription, real payments at Razorpay, email as delivered to a real mailbox (its
rules are unit-tested), files in the real storage, and phones.

**Standard for a fix:** a test that fails without it.
