---
title: Security
type: explanation
status: partial
last-reviewed: 2026-12-27
---

# Security

How the application is protected: what each boundary trusts, what leaves the application, and the
findings that were closed, with the test that holds each one. To report a vulnerability, see
[`SECURITY.md`](../../SECURITY.md).

## Trust boundaries

| Boundary | Trust nothing from | Proof required |
|---|---|---|
| Browser → page or server action | ids, slugs, amounts, roles in the request | Session from better-auth; membership and role from the database; ownership predicate on every id ([Tenancy and authorisation](03-tenancy-and-authorisation.md)) |
| Browser → payment confirmation | the order id, the claim "I paid" | Signature over provider references, then the provider's own record of the amount ([Commerce and ledger](04-commerce-and-ledger.md)) |
| Vendor → webhook | the body, including `notes` we set ourselves | Body capped at 256 KB; HMAC of the raw body with the webhook secret (Razorpay: current or previous); payload validated against a schema; ids resolved from our rows |
| Browser → chat service | which chats exist, who is in them | An hour-long token from `connectChat`, made only after `desiredChats` has the person in the chat; every right not needed is taken away at the service ([Chat](08-chat.md)) |
| Scheduler → cron route | the caller | Bearer `CRON_SECRET`, compared in constant time |
| Internet → database | everything | No path except through the application |

Server actions are public endpoints: anyone can post to one without loading its page.
Authorisation on a page or layout does not protect the action behind it.

## Rate limits

`rateLimit(policy)` in `src/lib/safe-action.ts` is middleware on the action clients; each
limited action names its policy (`src/lib/rate-limit.ts`, a sliding window in Upstash Redis).
The policies cover checkout, subscriptions, refund requests, the cart, creating and trying coupons, uploads, discussion
posts, reviews and reports of them, "Notify me", complaints, applications, roster imports and invitations. The limits are set to stop scripted abuse and should never be felt by a person. Mail to addresses that a
person typed has a second, daily cap counted in the database, resends included
([Tenancy and authorisation](03-tenancy-and-authorisation.md)).

- **Who is counted.** A signed-in caller by user id. A signed-out caller by the client IP that
  the host vouches for (`src/lib/request-ip.ts`), never `x-forwarded-for` as the client sent it:
  on Vercel, `x-vercel-forwarded-for`, which Vercel sets itself to prevent spoofing.
- **Failure.** A rate limit is abuse protection, not authorisation, so it fails open: a Redis
  error, or a round trip over 800 ms, lets the call through and is reported through the Sentry
  throttle. Every deployment needs the Upstash variables; local development runs without them.
- **Failure on auth endpoints.** Neither open nor closed: when Redis is missing, over 800 ms or
  refusing commands, each server instance counts in its own memory with the same limits. Nobody
  is locked out, and guessing at a password or a two-factor code is never unlimited.

## Passwords and new addresses

- **Choosing a password** (sign-up, reset, change): at least 10 characters, and not one listed by
  Have I Been Pwned (`src/lib/auth/password-policy.ts`). Only the first five characters of the
  password's SHA-1 hash are sent. If the service fails or takes over 2 seconds the password is
  let through and the failure reported. Sign-in checks neither rule, so older passwords still work.
- **Confirming an address.** Sign-up mails a 6-digit code, which the person types on the same page.
  It works for 10 minutes and once, stops after 5 wrong tries, is stored encrypted, and is replaced
  when a new one is sent. There is no confirmation link: that endpoint is switched off, and so are
  the code plugin's other endpoints (sign-in, reset and email change by code). The two email-change
  ones are still used from inside the application (see "The account page").
- **The code needs the account's password too** (`carriesAccountPassword` in
  `src/lib/auth/email-code.ts`). Otherwise a stranger could sign up with someone's address, wait for
  the owner to confirm it, and get in with the password the stranger chose. The owner gets the
  account back with a password reset.
- **Limits.** 5 checks a minute and 3 new codes in 5 minutes per caller, and 5 new codes a day per
  address, counted in Redis under a hash of the address.
- **No account is revealed.** A wrong password, an unknown address and a wrong code get one answer;
  so do a request for a code that is sent and one that is not. Sign-up answers the same for an
  address that is taken.

## The account page

`/account` is for any signed-in person; its actions are in `src/actions/account.ts`.

- **Password.** Changing it needs the current one and signs out every other device. Someone who only
  uses Google can set a first password through the ordinary reset email.
- **Email address.** Needs the password (someone without one needs a sign-in in the last 15
  minutes), then a code sent to the new address. The old address is told afterwards, and earlier
  reset links stop working. A taken address gets the same answer as a free one. Staff with
  two-factor set up need a session that has passed it. Access already held (enrolments, taken-up
  seats, memberships) belongs to the account and stays; a seat or invitation still waiting for the
  old address can be taken up with the link in that mailbox
  ([Tenancy and authorisation](03-tenancy-and-authorisation.md), "Seats need consent").
- **Devices.** The list holds a session's id, a coarse device name and its last activity, never its
  token. Signing one out names the owner in the same delete. Better-auth's session endpoints answer
  with tokens, so they are switched off (`UNUSED_SESSION_ENDPOINTS` in `src/lib/auth/account.ts`).
- **Limits.** 10 password tries in 15 minutes and 5 email-change codes a day, per account.
- **Audit.** Password change and reset, email change and signing out devices each leave a row, with
  no addresses in it. It is written just after the change, not in the same transaction, for the
  two that better-auth makes (password and email).

Held by `tests/unit/account.test.ts` and `tests/integration/account.test.ts`.

## Two-factor for platform staff

Staff can approve refunds and organisations, so a password or a Google account is not enough for them.
Everyone with a platform role other than USER (`isStaffRole` in `src/lib/auth/admin-access.ts`)
needs an authenticator app. Other people are not offered it, and the endpoint refuses them.

- **Where it is enforced.** In `getSession` (`src/lib/auth/session.ts`), which every guard and every
  action client reads. Until two-factor is set up and this session has passed it, `user.role` reads
  USER there. Staff can use the rest of the site and sign out, but no check for staff succeeds.
  Admin pages then lead to the set-up page or the code page. A unit test fails if anything else in
  the application reads a session from better-auth.
- **How a session is known to have passed.** When a code is accepted, `recordTwoFactorPass`
  (`src/lib/auth/two-factor.ts`) writes a row to `verifications` that names the session by id and
  the set-up it was made with. The server makes the id, no request can set it, and every sign-in,
  password change or replaced session gets a new one, so a pass is never inherited. It lasts 7 days.
- **Every way of signing in.** Better-auth asks for the code only after a password. A session made any
  other way (Google, a trusted device, the code that confirms an address) has no pass, so the
  staff pages ask for one.
- **Setting it up** needs a sign-in in the last 15 minutes, and the password if the account has one.
  It counts after one right code. The QR code is drawn in the browser. Backup codes are shown once.
- **Turning it off, moving to a new phone and making new backup codes** need a code typed just then
  or a backup code (`src/actions/two-factor.ts`), and leave an audit row in the same transaction.
  Turning it off ends every session. Better-auth's own endpoints for these ask only for a password, so
  they are switched off (`UNUSED_TWO_FACTOR_ENDPOINTS`).
- **Limits.** 5 codes a minute per caller, and 10 codes in 15 minutes per account, right or wrong,
  from any address (`checkTwoFactorRequest`).
- **Recovery.** A backup code. There is no reset by email: whoever holds the mailbox could use it. If
  both are lost, the owner resets the account by hand
  ([Deployment runbook](../deployment/01-deployment-runbook.md), section 10).
- **Known limit.** Better-auth accepts the same authenticator code again until it expires, up to
  90 seconds, so a code read over someone's shoulder can be reused in that time.

Held by `tests/unit/staff-two-factor.test.ts` and `tests/integration/staff-two-factor.test.ts`.

## What leaves the application

- **Sentry** (`src/lib/sentry-privacy.ts`). No cookies, bodies, query strings, database values,
  local variables or inferred user details are collected, and only three harmless request
  headers. The SDK treats an unset option as "collect", so all are stated. The secret part of
  every link that acts for its reader (invitations, reminders, "Notify me", stop links, a copy of one's data, password reset), of the signed addresses of
  videos and files, and the hash prefix sent to the breached-password service are removed from the URLs in every event, span and
  log. `tests/unit/sentry-privacy.test.ts` goes through the folders in `src/app`: a new page with a parameter in its address
  fails it until somebody says whether that is a secret. We attach the user
  id ourselves.
- **Session replay** starts only once the visitor chooses "Accept all", with text and inputs
  masked and media blocked. Withdrawing the choice stops it and drops the part not yet sent. It
  never records a page whose address is a credential
  (`src/lib/observability/consented-replay.ts`).
- **Email.** Plain text is escaped in the HTML part and subjects are single-line
  (`src/lib/email/index.ts`). Names of people and organisations may not contain links, angle
  brackets or hidden characters (`src/lib/names.ts`), because they reach people who do not know
  the sender.
- **Breached-password check.** Five characters of a hash, sent from the server without the person's
  address or IP (above).
- **Chat.** Once it is switched on, the names of the people in a chat and what they write go to the chat service. No email address, phone number
  or picture does. What happens to it later: [Chat](08-chat.md).
- **Formatted text.** Lessons and course descriptions are Markdown, shown by one component
  (`src/components/shared/formatted-text.tsx`). It builds React elements from the parts it knows and never uses HTML from a
  text; only `http`, `https` and `mailto` addresses become links, and pictures from other sites are not loaded.
- **Pictures of courses and projects** are in the bucket anyone can read, also before the item is on sale and until they are
  replaced. Their addresses can't be guessed. JPG and PNG only, up to 2 MB, which the bucket itself holds to
  ([Deployment runbook](../deployment/01-deployment-runbook.md), section 1). What is sent there is online before it is saved, so
  only a studio that staff have approved can upload one (right `pictures.upload`).
- **Files.** An upload becomes usable only after storage reports the announced size and type
  (`completeMediaUpload` in `src/lib/storage.ts`); a mismatch is deleted. PDFs and common images
  open in the browser, and every other type is sent as a download.
- **Uploaded video** (`src/lib/video/`). The browser sends the file straight to the host. The host gets our own id
  and no name of a person or file. A video is private from its first second and is not shown when the host says
  otherwise. Playback addresses are signed, end after the length of the video plus an hour (six at most) and are made
  only by `lessonPlayback` and `recordingPlayback`, right after their access check; the player asks again when they end.
  There is no copy protection: someone with access can record their screen or pass an address on until it ends.
- **Embedded pages.** A lesson can show only the sites in `src/lib/learning/embed-hosts.ts`. The action, the page
  and the browser's content security policy read the same list.
- **Database.** Every connection that is not to this machine uses TLS. Set
  `DATABASE_CA_CERT` on every deployment, so that the server's certificate is verified as well.

## Complaints

`/complaints` takes a complaint from anyone, also someone signed in who has not confirmed their age; its
actions use `openActionClient`, and nothing else does. The form can make us write to an address its
sender typed, so such an address gets only the complaint number and a link, never the typed text; the full
copy goes to a signed-in person's own address. Emails are counted in the database under a lock before they are sent: 3 a day per
unproven address and 20 in all, and 20 urgent ones to the grievance officer apart from these
(`src/lib/complaints/mail.ts`). Over that the complaint is still recorded. A status needs the random
number and the address. Audit rows hold no name, address or text. Known limit: without Redis nothing limits how many complaints are recorded.

## Administration

Platform staff act through our own actions, where `writeAudit` (`src/lib/audit.ts`) records a change
in the same transaction that makes it. Better-auth's own `/admin/*` endpoints (set a role, set a
password, impersonate, ban, remove) keep no such record. Nothing uses them, so all of them are switched off (`disabledPaths` in `src/lib/auth/index.ts`), and a unit
test fails if an upgrade adds one. The first administrator is made with SQL
([Deployment runbook](../deployment/01-deployment-runbook.md), section 10).

**Blocking an account** (`/admin/accounts`, `src/lib/auth/block-account.ts`) uses the plugin's own columns `banned`, `ban_reason` and
`ban_expires`, so sign-in refuses the person and `withoutClosedAccounts` ends what is open. Only an ADMIN may, and only for
an account with the role USER: one statement checks that and blocks. The same transaction deletes the sessions and writes the audit row, which
holds the code of the reason; the words that the person reads are in `ban_reason`, which an erasure empties. After
the commit the chat sync takes the person out of every chat, and an email says why and how to object. Projects, students, seats,
organisations and memberships go on: the page lists them (`runningOf`), and staff decide about each.
Held by `tests/integration/block-account.test.ts`.

**Looking a person up** (`src/lib/auth/find-person.ts`): on the same page staff find somebody by email address, account id, order
number or certificate code, and read their orders, courses, projects, certificates, complaints and memberships, never a chat, handed-in work or
the text of a complaint. Every look writes an audit row `user.viewed` (who looked at whom, and by what they were found) before anything is shown.
Which account was found by which address is never in the row.

**A certificate taken back for cheating** (`src/lib/credentials/staff-revoke.ts`), see [Data model](02-data-model.md), "Credentials". Never one's own.
**Mentors** (`/admin/mentors`): `MENTOR_DECISIONS` in `src/lib/learning/mentor-decisions.ts` says which decision fits which state. Nobody decides
about themselves. Held by `tests/integration/staff-tools.test.ts`.

## Closed after pull request old#93 (hardening follow-ups)

| Finding | How it is held closed |
|---|---|
| `pnpm db:seed` would write demo data into whatever database `DIRECT_URL` named | `prisma/seeds/guard.ts` refuses a non-local database unless `SEED_ALLOW_REMOTE_TARGET` names its `user@host:port/database` exactly (Supabase projects share a pooler host and differ only in the `postgres.<project-ref>` user); a remote database gets `SEED_SCOPE=reference` unless `SEED_SCOPE=demo` is explicit, and `NODE_ENV=production` forces reference data; `tests/unit/seed-guard.test.ts` |
| With `RESEND_API_KEY` unset, password-reset and verification links were written to the server log, and previews could mail any address in their database | `src/lib/email/delivery-guard.ts`: a deploy without a key throws and reports instead of logging; bodies are logged only under `next dev`; outside the production deploy mail goes only to `EMAIL_ALLOWLIST`; `tests/unit/email-delivery-guard.test.ts` |
| Server actions had no rate limit | Rate limits, above; `tests/unit/rate-limit.test.ts` |
| The Razorpay webhook had no rotation window for its secret, and its payload was cast | `RAZORPAY_WEBHOOK_SECRET_PREVIOUS`; `razorpayEventSchema`; `tests/integration/webhooks.test.ts` |
| Webhook bodies were read whole before the signature check | `readBodyCapped`, 256 KB, both webhook routes |
| The cron bearer check was a plain string comparison | `bearerMatches` in `src/lib/http-guards.ts`, both cron routes |
| A bad signature or a failing job sent one Sentry event each, so an anonymous caller could drain the quota | [Async and reliability](05-async-and-reliability.md), "Error reporting budget" |

The seed creates its demo tenants and users on reserved `.test` addresses, without credentials.

## Closed on 2026-11-11 (pull request old#93)

| Finding | How it is held closed |
|---|---|
| Payment replay across orders; amount never checked | Order resolved from the verified provider order ref; amount confirmed; `tests/integration/checkout.test.ts` |
| Cross-tenant writes through unbound child ids | Ownership predicate in each statement; ESLint rule; `tests/integration/tenancy.test.ts` |
| Suspended tenants kept access | `tenantDenial`; unit and integration tests |
| Preview and `dev` deployments unlocked every dashboard for any signed-in user | Bypass deleted; a unit test fails if `src/lib/deploy-context.ts` exports anything that could widen access |
| Double refunds; refunds stranded mid-way | Compare-and-swap, idempotent provider call, sweeper; `tests/integration/refunds.test.ts` |
| The webhook of the former video supplier was unauthenticated when its secret was unset | Route deleted; the video webhook refuses every request without a secret |
| Sentry example page and API route deployed without authentication | Deleted |
| Webhook signature comparison could throw on a multibyte input | Byte lengths compared before `timingSafeEqual` (every webhook) |
| Helpers exported from a `"use server"` file were callable endpoints | Moved to `src/lib/commerce/cart.ts`; `tests/unit/actions-are-actions.test.ts` |

## Claims on public pages

A public page may only describe what works. Testimonials, statistics, named people and success
stories appear only when they are bound to real, consented data (issue old#37). Reviews are: each has a proof that its writer
took the item ([ADR 0039](../decisions/0039-reviews-from-buyers.md)), and without one the page says nothing about reviews. Phrases for things
that are not built are refused by `tests/unit/public-claims.test.ts`.

## Secrets

- Secrets live in the hosting provider's environment settings and in a local `.env`, both
  outside git. `.env*`, `.mcp.json` and `opencode.json` are gitignored and have no history.
- `.env.example` lists every variable with empty values.
- No secret belongs in Notion, an issue, a pull request or a document. The Notion "Access &
  Accounts Register" lists accounts and where their secrets are stored, never the values.

## Personal data

- A user is anonymised rather than deleted (`User.erasedAt` in the schema), so
  invoices and ledger entries survive for the statutory retention period. See "A copy, and an erasure" below.
- The audit log is permanent, so it must hold no names, addresses, phone numbers or text
  that somebody typed freely. The IP address and browser behind an audited request are in `AuditRequestContext`, which the daily job empties
  (`src/lib/audit.ts`).
- Consent is recorded by `src/lib/consent`: the exact notice text per version (`NoticeVersion`) and
  each person's answers (`ConsentRecord`), neither of which can be changed. Consent to being
  recorded is given per live session. The 18+ confirmation and the acceptance of the terms and privacy notice are recorded once a new address is confirmed, or at the one-time gate
  ([Tenancy and authorisation](03-tenancy-and-authorisation.md)); the words shown are in
  `src/lib/consent/notices.ts`.
- A credential's public page can be opened by anyone with its code. `loadPublicCredential` is the only
  reader for it. The student can hide the scores (`Credential.showScores`, shown by default), and a
  mentor is named only while they consent (`MENTOR_NAME_PUBLIC`, off by default). It never holds what the
  mentor wrote, an email address, the student's work, an earlier attempt, or why a credential was
  revoked, except that a refund is named as one.
- The public page of a course or project names its instructors or author only while each of them consents
  (`CONTENT_NAME_PUBLIC`, off by default); `src/lib/content-names.ts` is the only reader for it.
- A review shows a short name only while its writer agrees (`REVIEW_NAME_PUBLIC`, off by default). Its text can hold anything a
  person typed; it is shown as plain text, never as a link. Earlier texts are in `product_review_versions` for 90 days.
- A portfolio is hidden until its person shares it and agrees (`PORTFOLIO_PUBLIC`); `src/lib/portfolio/public-view.ts` is the only
  reader for it. It never holds an email address, a phone number, an issuer, a mentor or a hidden score. Its text is plain text;
  text and links with an insult, a phone number or an email address are refused when they are saved. Links are http and https
  only, carry `nofollow`, and go straight to their target.
  The page and its editor are switched off (`portfolio` at `/admin/flags`) until their words are approved.
- An address that somebody gave up is stored as an HMAC with a purpose of its own (`addressHash` in `src/lib/portfolio/address.ts`). It
  can be compared with a new address and not read. An erasure cuts its link to the person. If `BETTER_AUTH_SECRET` changes,
  the addresses that wait are free at once.
- `product_interests.email` holds addresses of people without an account. Nobody but the jobs reads them, and they go after 3
  days without a yes, a day after the message, or after 12 months ([Async and reliability](05-async-and-reliability.md)).
- India's Digital Personal Data Protection Rules were notified in November 2025. The main
  obligations (notice, security safeguards, breach intimation, erasure, data-principal rights)
  apply from about 13 May 2027. The policy register
  is kept in Notion (Elluminar / Legal, Tax & Compliance).

## A copy, and an erasure

`/account/data` gives a person one file with their data and lets them have their account erased
([ADR 0038](../decisions/0038-privacy-requests.md)). Both forms are switched off (`privacy-requests` at `/admin/flags`) until
their words are approved. Until then people write to us through the complaints form, and staff open the same request from there.

- **Who it is** is asked again (`confirmPerson` in `src/lib/auth/confirm-person.ts`): the password, or a sign-in in the last 15
  minutes. An erasure then waits 7 days, and an email to the account's address says how to stop it, so a stolen session can't
  delete an account unseen.
- **The copy** (`buildCopy` in `src/lib/privacy/export.ts`) names every column it gives out. It is the answer of one call: not
  stored, not cached, five a day at most. Links to files end after an hour. It says why an account is blocked.
- **Somebody who can't sign in**, such as a blocked person, gets the copy with a link (`src/lib/privacy/copy-link.ts`). Staff say how they
  checked who is asking, and only which way it was goes into the audit log. The link goes to the address of the account alone, ends
  after 48 hours, and works once: only its button hands out the file, and that closes the request. A file for staff to send was
  rejected, because everything about a person would then lie in our downloads and mailboxes. While somebody else may read that
  mailbox, no link is sent, and staff answer by hand.
- **The erasure** (`src/lib/privacy/erase.ts`) runs in the daily job: our database in one transaction, under the lock of the account, then
  the suppliers. What is in the way is in `findBlockers`. Nothing switches a trigger off.
- **What happens to each table** is in `src/lib/privacy/personal-data.ts`. Whoever adds a table or a text column decides there.
- **Afterwards** the same address can sign up as a new person. Invitations, seats and codes for the old one are gone.
- **Known limit.** The last email is sent once: its address is no longer stored, so a failure can't be repeated.

Held by `tests/unit/personal-data.test.ts` and `tests/integration/privacy-requests.test.ts`.

## Messages in the browser

The browser gives us an address and two keys (`BrowserSubscription`). They are personal data: they are deleted with the session or the
account, and a person's copy holds the address but not the keys. Whoever had both could show that browser a message only with our private
key, which stays on the server. The list of allowed hosts in `src/lib/browser-messages/endpoints.ts` keeps our server from being
sent to an address inside a network. The policy of the pages needed no change: `worker-src 'self'` allows the script, and the browser
itself talks to the push service. `/sw.js` has a policy of its own that loads nothing.

## How long data is kept

The times that delete something stand in one file, `src/lib/retention.ts`, and the daily job applies them
([Async and reliability](05-async-and-reliability.md), "Daily maintenance"). A unit test compares that file with this list.
**Agreed**: in the wording that the owner approved as a draft on 27 December 2026. **Proposal**: the owner still has to say
yes. The lawyer has confirmed none of them (issue #40).

### Deleted by itself

| Data | In code | Kept | Why | Confirmed |
|---|---|---|---|---|
| IP address and browser behind an audit row | `auditAddresses` | 90 days | To look into misuse. The row stays, without them | Agreed |
| Reminder emails | `outboxEmails` | 30 days after the time they were for | To send again after a failure, and to answer questions | Agreed |
| Messages to a browser, without their words | `browserMessages` | 7 days after the time they were for | So that nobody is told twice | Proposal |
| Complaints | `complaints` | 2 years after the answer | A person has that long to go to a consumer commission | Agreed |
| Complaints closed as spam | `spamComplaints` | 90 days | In case it was none | Agreed |
| Text of messages from the payment provider, with names, emails and phone numbers of buyers | `paymentMessages` | 180 days after it was handled | Longer than a card payment is usually disputed | Proposal |
| Report files of colleges and companies | `reportFiles` | 30 days | The report can be made again | Proposal |
| Notices in the app | `notices` | 12 months | What they are about has its own page | Proposal |
| What a review said before it was changed, and a review its writer deleted | `reviewTexts` | 90 days | For a complaint about it. Nobody sees it on a page | Proposal |
| Who waits for a course or project ("Notify me") | `waitingAddresses` | 12 months, less when the item is gone for good | To send the one message | Proposal |
| An address that never said yes to that | `unconfirmedAddresses` | 3 days | The question in the mailbox works that long | Proposal |
| An entry whose message went out, or whose owner said no | `finishedWaiting` | 1 day | The limits of a day are counted from it | Proposal |
| A portfolio address that somebody gave up, as a hash that nobody can read | `givenUpAddresses` | 12 months | An old CV still leads to it, and its readers would take the next owner for the person | Proposal |
| Chats: our copy, and at the chat service | `chats` | 12 months after the chat closed, longer while a report is open | To settle a complaint or an appeal | Proposal |
| Proof that a chat event was handled, without its text | `chatEvents` | 30 days | So that it is not handled twice | Proposal |
| Recordings of classes | `classRecordings` | 90 days after the cohort ended | To watch a class again. Students are told this number | Proposal |
| Uploads that were never finished | `unfinishedUploads` | 1 day | Nothing uses them | Proposal |

- **A payment message keeps its text longer** while a refund, a dispute or a complaint of its buyer is open (`emptyOldPaymentMessages` in `src/lib/commerce/payment-messages.ts`). **One that failed keeps its text until it was handled, because it
  can only be repeated from that text.** Staff try it again or close it at `/admin/payment-messages`; the time is counted from then on. The row, its number and its result stay, so a message that comes twice is
  still handled once. The payment and the books are other rows and are not touched.
- **A report** stays in the list and says "deleted, make a new one" (`deleteOldReportFiles` in `src/lib/enterprise/reports.ts`).

### Not on a timer

| Data | Kept | Why |
|---|---|---|
| Name, email, phone, sign-in data | Until an erasure | To provide the service |
| Hand-ins, answers, messages | Until an erasure | They are the person's own record |
| Marks, reviews, progress | For ever, without a name after an erasure | The certificate and the mentor's fee rest on them |
| Orders, invoices, credit notes, the books | At least 8 financial years (proposal) | Company and tax law |
| Consent answers | The life of the account and 8 years (proposal) | To prove what was agreed |
| Certificates | For ever, without the name after an erasure, or until the person wants them deleted | Somebody can check one at any time |
| Name and email a college keeps of someone who left | No end yet. Proposal: the contract and 1 year | The college's record of what it paid for |
| Audit rows, and requests about personal data | For ever | They hold no personal data, and prove what was done |
| Backups | As long as the database host keeps them | They run out by themselves |

## Environments

Each environment has its own database, and its own variables scoped to it on the host
([ADR 0003](../decisions/0003-database-and-data-api.md),
[ADR 0017](../decisions/0017-new-supabase-project.md)):

- Production's credentials are set for production only. Previews, `dev` and local runs use the
  development project and never point at production.
- The development project never holds real personal data. Production never holds demo data: it is
  seeded with `SEED_SCOPE=reference` only.
- A preview is built only from a branch of this repository. A pull request from a fork gets no
  deployment, because its code would run with the preview's variables.

The settings that enforce this are in the
[Deployment runbook](../deployment/01-deployment-runbook.md), sections 1, 6 and 12.
