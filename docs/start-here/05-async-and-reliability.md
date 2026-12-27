---
title: Async and reliability
type: explanation
status: partial
last-reviewed: 2026-12-27
---

# Async and reliability

**Status:** describes `dev` after pull request old#93 (2026-11-11) and the hardening follow-ups
after it. Decision:
[ADR 0007](../decisions/0007-postgres-as-the-queue.md). Both jobs are Vercel Schedules, declared in
`vercel.ts`; they run on production and not on previews.

## What runs outside a user request

| Work | Trigger | File |
|---|---|---|
| Payment, refund and subscription events | Razorpay webhook | `src/app/api/webhooks/razorpay/route.ts`, `src/lib/commerce/razorpay-events.ts` |
| Uploaded videos that are ready or failed | Webhook of the video host | `src/app/api/webhooks/video/route.ts` |
| Chat events | Stream webhook, then the sweeper for a failed one | `src/app/api/webhooks/stream/route.ts`, `src/lib/chat/events.ts` |
| Who is in each chat | `after()` in the action that changes access, then the sweeper for all chats | `src/lib/chat/sync.ts`; see [Chat](08-chat.md) |
| Daily maintenance | Vercel Schedule calling `/api/cron/maintenance` with a bearer secret | `vercel.ts`, `src/app/api/cron/maintenance/route.ts` |
| Money-path sweeper, every 15 minutes on Hobby, 10 on Pro | Vercel Schedule calling `/api/cron/sweep` with the same secret | `vercel.ts`, `src/lib/sweep.ts` |
| Report export | `after()` in the action, with the daily job as backstop | `src/actions/reports.ts` |
| Email | Inline, awaited, after the transaction commits; one choke point, `sendEmail` | `src/lib/email/` |
| Email and browser message about a class or call that changed and is near | `after()` in the action, from the same two queues; the sweeper takes over what fails | `src/lib/class-changes.ts`, `sendChangeNow` in `src/lib/reminders.ts` |
| Reminder email | The first step of the sweeper, from the `OutboxEmail` table | `src/lib/reminders.ts`, `src/lib/email/outbox.ts` |
| Messages in the browser | Queued with the notice; sent by the sweeper from the `BrowserMessage` table | `src/lib/browser-messages/` |
| Notices in the app | Inline, with the event, through one function, `notify` | `src/lib/notices/` |

There is no queue, worker or retry service. Postgres is the only durable store.

## Webhook inbox

All webhook routes refuse a body over 256 KB with 413 before buffering it
(`readBodyCapped` in `src/lib/http-guards.ts`). Every incoming event is written to
`WebhookEvent`, unique on `(provider, eventRef)`, before it is processed. The Razorpay handler
verifies the signature (failing closed, against the current or the previous secret), skips
events already `PROCESSED` or `SKIPPED`, validates the payload against a schema, processes
inline, and returns 500 on failure so Razorpay retries. A signed payload of a shape we do not
recognise, or a body that is not JSON, is stored as `SKIPPED` with the reason in `error` and
answered 2xx; so is a well-formed event we do not act on. A failure no retry can fix (the provider's amount contradicts ours) is answered with
2xx and kept as `FAILED` with an error starting `PERMANENT:`, because Razorpay disables a webhook
whose deliveries fail for 24 hours.

The webhook of the video host is refused when its secret is unset, the signature is wrong or it is older than five
minutes. The host sends no event id, so the hash of the body is the key. What the event says is not believed: it only
names the video that `syncVideo` (`src/lib/video/assets.ts`) then asks the host about. An event about a video this
database doesn't know is `SKIPPED`, because an account has one webhook address and may serve several deployments.

Processing stays inline on purpose. Razorpay's retries are the first line of recovery;
acknowledging before processing would throw them away. Razorpay treats a response slower than five
seconds as a failure. Answering inside that is a target, not a guarantee: running compute next
to the database ([ADR 0002](../decisions/0002-host-on-vercel-mumbai.md)) removes
most of the latency, but the handler still awaits the receipt email after fulfilment. A slow
answer costs a redelivery, which the idempotent handler absorbs.

## The sweeper

`/api/cron/sweep` runs the steps in `src/lib/sweep.ts`. It sends what is due, and is the second net under the webhook. Each step
is idempotent and has time of its own ("The time of a run" below), and one step failing does not skip the others.

**Reminder email** (`sweepReminders`, see "Reminder email") and **messages in the browser** (`sweepBrowserMessages`) come first, because a
class that is near can't wait for a slow payment provider. An email about something that a later step does goes out with the next run. Then:

1. **Webhook events** that failed, or were left in `PROCESSING` because the function died, are
   reprocessed (`retryFailedRazorpayEvents`). The sweeper claims an event by a compare-and-swap
   that increments `attempts`, so its retries count towards the limit like Razorpay's
   redeliveries do. An event with N attempts is retried once its age since first receipt
   reaches the N-th step of the schedule in `src/lib/commerce/event-retry.ts`: 10 minutes after
   one attempt, rising to 36 hours after eleven. The table is keyed on age because the row has
   no "last attempted" column. After 12 attempts it is left alone and one error is sent to Sentry.
   Permanent failures are never retried. Both wait for staff at `/admin/payment-messages`
   (`src/lib/commerce/failed-messages.ts`): "try again" runs the same handler once, so the money rules stay with it, and
   "close" makes the event `SKIPPED` with a note.
2. **Refunds** stuck in `PROCESSING` for more than 10 minutes are finished or failed
   (`sweepStuckRefunds`): the provider is asked whether it already holds a refund for that id
   before a new one is requested. Twenty are tried per run, the one tried longest ago first, so
   refunds that stay open cannot hold back the rest.
   A refund that Razorpay does not hold yet waits while its payment is disputed.
3. **Disputes** that named a payment we did not have yet are matched to it, and a lost one that waited
   for a refund in flight is settled (`sweepDisputes`), 50 per run. A
   mandate that Razorpay has not confirmed as cancelled is tried again hourly.
   Then **seats of cancelled cohorts** for which nobody asked the money back yet get their refund request
   (`requestCohortRefunds`), 100 per run, for staff to approve.
4. **Orders that expired in the last 24 hours** are checked with the provider and fulfilled if
   they were paid (`reconcileUnpaidOrders`), which covers a webhook that never landed and a
   browser that loaded an older build mid-payment. An order is asked about at most every 10
   minutes in its first hour, every 2 hours until the sixth and every 6 hours after that, about
   ten times in all. A run asks about at most 25 just-expired and 15 older orders, the one asked
   about longest ago first. `Payment.updatedAt` records the last check, so a late or missed run
   delays a check but does not lose it. An order paid later than that needs a manual check.
5. **Chats**: events that failed are handled, and who is in each chat is compared ([Chat](08-chat.md)).
6. **Uploaded videos** that should be ready by now are asked about at the host (`sweepVideos` in
   `src/lib/video/jobs.ts`), 20 per run, the one asked about longest ago first. It is the net
   under the video webhook, and works without it.

The sweep reports to the Sentry cron monitor `money-sweep`; a step that fails makes the check-in
an error.

## Daily maintenance

One endpoint, wrapped in the Sentry cron monitor `daily-maintenance`, runs the steps in
`src/lib/maintenance.ts`, cheapest first. The single statements abandon stale carts, expire
pending orders, end the access of subscriptions that lapsed past their paid period, and delete what has had its time:
addresses behind audit rows, outbox email, closed complaints, old notices, what a review said before it was changed or deleted, and who waited for a course or project. It empties the text of old payment
messages and takes the files off old reports. It erases accounts whose owners asked for it 7 days ago, if nothing is in the way,
and asks suppliers again that had not finished
([ADR 0038](../decisions/0038-privacy-requests.md)). All times: [Security](06-security.md), "How long data is kept". It removes
uploads that never became usable within a day and files marked for deletion, first
the stored file and then the row (`clearUnfinishedUploads` in `src/lib/storage.ts`); finished files stay. Then it counts unrecovered webhook events and
licence renewals into the audit log and expires each licence past its end in its own transaction,
together with the access and unfinished project runs it paid for. It reminds staff, daily, of each dispute
whose reply is due within three days (`remindAboutDisputes`). It sends answers to complaints, then copies, that could not be
emailed (`src/lib/complaints/daily.ts`). It tells staff, weekly, when
the year's sales near the GST registration limit (`src/lib/commerce/turnover.ts`), and in one notice about all contracts, weekly
when a payment is due within 7 days and daily when one is late (`src/lib/enterprise/contract-payments.ts`). Students and administrators of a free trial
are told in the app before it ends (`src/lib/enterprise/trials.ts`). It looks for projects in progress
without a mentor (`src/lib/learning/vacancy-reminders.ts`): a
learner who paid is told once when the refund option opens after 7 days. It looks at due dates
(`src/lib/learning/due-date-reminders.ts`), see "Due dates" below. Then it tells staff in one notice what waits for them, see
"What waits for staff". It issues the credential of any
project that passed without one (`src/lib/credentials/retry.ts`), gives back a course certificate that a refund took
away once its learner has enrolled again, and tells staff when one is still missing
after a day. Before that it grades timed quiz attempts that ran out and were never opened again, on the
answers saved (`src/lib/learning/quiz-attempts.ts`); opening the course or the quiz does the same at once. It deletes recordings of
classes whose time is over, gives up video uploads that are not finished after a day, and deletes videos that nothing uses, at the
host first; what the host refuses is tried again the next day (`src/lib/video/jobs.ts`). Staff are told weekly
when the minutes watched this month reach four fifths of the number in the settings. Last, it retries stuck report
exports and re-grants subscription credits in batches of 200. Access with an end date needs no
step, because readers compare the date. A failing step, licence or subscription is reported and the rest still run;
the response is then 500 and names the steps. Expiring an order is bookkeeping only: a capture
that arrives later is still fulfilled, unless it would use a coupon again
([Commerce and ledger](04-commerce-and-ledger.md)).

Both cron routes accept `GET` only, and compare the bearer secret in constant time,
byte lengths first (`bearerMatches` in `src/lib/http-guards.ts`).

## The time of a run

A call of a function gets 300 seconds (`maxDuration` in both routes). Both timers run their steps with `runSteps`
(`src/lib/timed-steps.ts`), which shares out 280 of them; the rest is for the start and the answer.

- **Each step has seconds of its own**, which no other step can take. It is told until when it may begin something new (`until`), and
  looks at that before each row. What it leaves is still due for the next run.
- **What a step doesn't use goes to the next one.** So the numbers below are the least a step has, and mostly it has more.
- **Then the run goes on without it.** The second number is how long the last thing may take, such as one call to the payment
  provider. A step that still hasn't ended is reported and named in `failedSteps`. It may end beside the next one, which is safe,
  because every step can run twice at once.
- The answer names in `cutShort` the steps that stopped because their time was up.

| The sweep, in this order | Begins new work for | Then for the last one |
|---|---|---|
| Reminder email | 45 s, half of it to queue | 10 s |
| Messages in the browser | 15 s | 10 s |
| Webhook events | 25 s | 10 s |
| Refunds | 25 s | 10 s |
| Disputes | 10 s | 5 s |
| Refund requests of cancelled cohorts | 10 s; it stops after 100 and doesn't look at the clock | 5 s |
| Unpaid orders | 30 s | 10 s |
| Chats | 25 s | 10 s |
| Uploaded videos | 15 s | 10 s |

| The daily job | Begins new work for | Then for the last one |
|---|---|---|
| Steps of a few statements, 15 of them | 2 s each | 1 s |
| Erasures | 20 s | 12 s |
| Old notices, old report files, dispute deadlines, what waits for staff | 3 s each | 2 s |
| Text of old payment messages, due dates | 8 s each | 4 s |
| Unfinished uploads | 6 s | 4 s |
| Chats | 8 s | 8 s |
| Ended licences | 10 s | 5 s |
| Mail about complaints | 6 s | 10 s |
| Free trials that end, projects without a mentor | 4 s each | 2 s |
| Quiz attempts that ran out, missing certificates, certificates given back | 5 s each | 3 s |
| Stuck reports | 5 s | 5 s |
| Old recordings | 3 s | 5 s |
| Unused videos | 6 s | 8 s |
| Minutes of video | 2 s | 8 s |
| Subscription credits, last | 15 s | 5 s |

A new step needs a row in `SWEEP_STEPS` or in `TIMES` (`src/lib/maintenance.ts`). `tests/unit/cron-routes.test.ts` fails when the
limits together no longer fit, and holds that a payment provider that never answers stops nothing else.

## Error reporting budget

A failure that repeats must not cost one Sentry event per repetition: the sibling Familiarise
app lost Sentry for four weeks to a single failing job. `src/lib/observability/throttled-capture.ts`
holds two tools, both in memory per server instance (enough to bound volume; N warm instances
can each send one event per window):

- **One event per key per window** (`captureExceptionThrottled`, `captureMessageThrottled`),
  default ten minutes, carrying the number suppressed since the last one. Used for bad webhook
  signatures, retryable Razorpay event failures (per event type), unrecognised payloads, an
  event reaching its attempt limit, a missing or failing email provider and an unavailable rate
  limiter. A permanent Razorpay failure is keyed per event, because each is its own money
  problem.
- **One report per run** (`createRunReporter`) for the refund and reconciliation sweeps: the
  failures of a run are counted and sampled into one event per operation.

## Notices and choices

Every notice in the app and every email has a kind from one list, `NOTICE_KINDS` in `src/lib/notices/kinds.ts`. The list
says for each kind, separately for the app and for email, whether a person can switch it off, and if not, why. Without a kind
the code does not compile, and `tests/unit/notices.test.ts` fails when a file goes around the module. The same test holds
what cannot be switched off as a fixed list: codes, payments, results, changes of a project, class, cohort or access, complaints, a
first invitation, reviews of steps, and the work of mentors, studios and staff.

- **One question before anything goes out**: `whoGets` (`src/lib/notices/choices.ts`) says which people get a kind one way.
  An erased person gets nothing. A banned person gets only what the list marks `evenBanned`: payments and complaints,
  because their money and their rights go on. A first invitation, a proforma and an answer to a complaint sent without an
  account go to an address, so nobody is asked.
- **What is stored**: `NoticePreference` holds only what differs from the default. A choice about a kind that cannot be
  switched off is refused when written, and a row about one is ignored when read.
- **Email** that can be switched off always goes through the outbox. It is asked about when it is queued and again right
  before it is sent, so switching off also stops what already waits. Switched on again in time, it is still sent.
- **The link in an email** (`src/lib/notices/stop-links.ts`) is signed and names one person and one kind. It can only switch
  that one off. Opening it does nothing, because link scanners open links; the button of the page posts to
  `/api/unsubscribe`. The mail program's own button uses the headers `List-Unsubscribe` and `List-Unsubscribe-Post`, and acts
  at once. A reminder of an invitation keeps its own link, see "Invitations that wait".
- **News and offers** need a yes (`MARKETING_EMAIL`), and their link takes it back. Nothing sends any yet.
- **The number on the bell** counts at most ten rows of an index that holds only unread notices. An open page asks again once
  a minute while it can be seen, and that does not extend the session. Opening a notice marks it as read.

## What waits for staff

`src/lib/staff-work.ts` counts everything that waits for a person, each thing once: projects without a mentor, appeals, late
reviews, refunds, payment messages that failed for good, disputes, applications, content sent for approval, complaints, requests about personal data, reviews, chats,
portfolios and payouts. The dashboard at `/admin` lists it, the longest wait first, and the menu shows the same numbers. Add a new
queue there and nowhere else.

- **At once**, as a notice in the app: what somebody paid for (a refund request, a payment to return, a project without its first
  mentor) and what has a deadline (complaints, requests about personal data, disputes, appeals). Projects that a college's programme
  starts come many at a time, so they are left to the daily notice. The refunds of a cancelled cohort come with one notice for all.
- **Once a day**, one notice about all of it, with what is new and the next deadline, and none when nothing waits. It took the place of
  four daily notices about single queues. Staff who have not read it by 9 am get the same by email, in the share of mail that
  can wait.

## Teachers

A new question and homework are told in the app to the instructors that the course names, or to everybody on the team who may
teach when it names none (`src/lib/learning/course-news.ts`). Each question has a notice. Homework has one for each lesson until
it is read, because a whole class hands in the same. The email is off until a teacher switches it on: at 9 am, one for each
course, about what came in the day before and still waits, at most the share `courseNews` a day in all.

## A class or call that is set or changes

Its notice and its message in the browser are queued with the change, as before. When it begins within 24 hours, at its old time
or its new one, an email is queued too, because a reminder with the old time may be out. A class that is newly planned that near
is told the same way. Both leave right after the answer to
whoever changed it, not with the next sweep. They are the rows that the sweep would send, and each is claimed before it is sent,
so none goes out twice. The key holds the class and the moment of the change, and an email or message whose change is not the
newest any more is not sent. A cancelled cohort has one notice for all its classes, and what still waits about one of them is dropped. A class of 60 uses up the day's share of reminders.

## Quiet hours and the daily summary

Everybody has quiet hours from 22:00 to 08:00 until they choose others or none on their account page (`NoticeSettings`; no
row means the default). The times are in the account's time zone (`User.timezone`) if it names a real one, otherwise in
India's. No page asks for the zone, so every account made with our form has India's today.

- **Who waits** is said by each kind in `NOTICE_KINDS` (`quiet`), and a kind without it does not compile. `now` never waits:
  codes, a first invitation, complaints and requests, work for staff. The others wait until the quiet hours end, if at least
  so many minutes of their use are left then (`leaves`): half an hour for most, so that two runs of the sweep fit in, an hour
  for a class or call, four hours for a class or cohort that was moved or cancelled, which means one tomorrow before noon is told at
  once.
- **Too late in the morning means at once**, never "before the quiet hours". A reminder is only known once it is due, and for
  a class at 08:30 an email at 07:15 is better than one the evening before.
- **What somebody has just asked for** does not wait: a receipt goes out directly with `sendEmail`, and the question to an
  address that was just typed is marked `asked` in `REMINDER_EMAILS`.
- **Where:** the outbox asks right before sending and moves `nextAttemptAt`. A change of the choices makes everything that
  waits be looked at again. An address without an account has the default hours.
- **The wave at 08:00** stays inside the shares of the day, because they are counted at each send. Email that can't wait goes
  first, then what waited (`PATIENT_KINDS`). A class at 08:30 was told between 07:15 and 07:30, so it does not meet the wave.
  A class of 200 is still larger than the day's share: the first 60 get an email, and staff are told.

**One email a day** is a choice, off at first (`daily-summary`, kept as a `NoticePreference`). What can wait gets `summaryAt`, the
next 08:00, or the end of the quiet hours if 08:00 is in them. It goes alone if that would be too late: so does something that
became due in the half hour after a summary, because an email lives 24 hours.

1. At that moment `startSummary` asks about each waiting email once more. One that is no longer wanted goes back to waiting,
   one whose notice in the app was read (`noticeKey`), after what it is about, is closed. With none left there is no summary.
2. The summary is an outbox row of its own. Its key holds the person and the day, so two runs make one. The emails in it point
   to it (`summaryId`) and are sent with it, all of them or there is no summary. It counts as one email in the shares, and they count as none.
3. Its words are stored with the first attempt and never change, so a retry is recognised by Resend.
4. If the day has no place for it, the lines go by themselves. A result or refund then still has its own share.
5. After a failure it matters whether the provider **refused** it (`EmailRefusedError`) or the outcome is **unknown**, as after a timeout or
   when the run died (`inDoubt`). A refused one did not arrive: if the person stops something meanwhile, or its first line
   loses its use, the lines still wanted go by themselves. One that may have arrived is only ever tried again as it is, because its
   lines have other keys and would come twice. If the person stops something then, nothing more is sent, and its lines are lost
   with it; what they are about is on the site.

A blocked person never gets a summary, whatever they chose, because its links lead to pages they can't open. What may still reach
them, about their money and their rights, goes alone with its full text. A summary that waited for another try when the block came
is taken apart, also in doubt: such an email twice is better than one they can't use.

Reminders of an invitation are never in it, because their links are made when they are sent. The link to stop, in the
summary, ends the summary and leads to all choices.

## Messages in the browser

A person can allow messages on each device, under Account, Notifications. It is a way of its own in `NOTICE_KINDS` (`browser`),
next to the app and email: null for codes, money, rights and offers, and otherwise a choice. Without the two `WEB_PUSH_*` keys
the feature is nowhere. The code is in `src/lib/browser-messages/`.

- **Allowing** needs a press on our own button. Only then the browser asks its own question and `public/sw.js` is registered. That
  script shows a message and opens a page of ours on a click. It keeps no page and sees no request.
- **A device is a session** (`BrowserSubscription.sessionId`, deleted with it). So messages end when the person signs out there or
  signs that device out from another one, when a new password ends all sessions, and with an erasure. The sweep also ends those of
  a banned person and of a sign-in that ran out. A device that the push service calls gone (404 or 410) is deleted.
- **What it says** comes from `words.ts` alone, one sentence for each kind: no title, mark, result, amount or name, because it can be
  read on a locked screen. It is encrypted for the one browser, so its maker's servers carry it without reading it.
- **When it is queued**: `notify` queues it with a notice that is new, in the same transaction. A reminder before a class has no
  notice, so the sweep queues it with the email.
- **When it is sent**: by the sweep, so up to 15 minutes later, on the free hosting plan up to 30. Before each one it asks whether
  the notice was read, the kind switched off, the class cancelled, and whether it is night. A class that was moved or cancelled
  names its first time (`startsAt`), so one before noon is told at once. The daily summary is for email only.
- **Failures**: a service that is busy or down is asked again after 10, 30 and 120 minutes, and one that refuses is not. A message
  tried twice carries one tag, so a browser shows it once. There is no key as at Resend: a try that timed out and arrived can make a phone ring twice.
- **Limit**: `BROWSER_DAILY_LIMIT` in 24 hours for one person, of which `PATIENT_BROWSER_LIMIT` for what is not about a class.
- **Where we send**: only to the four known push services, over https (`endpoints.ts`), checked when stored and before each
  message, and no redirect is followed. Anybody can send us an address, and our server would otherwise write to it. A browser with another service can't be allowed; add
  its host there.
- **iPhone and iPad** show messages only for a site on the home screen (iOS 16.4 or later). `src/app/manifest.ts` makes that possible,
  and the page says how.

**The package** is `web-push`, the library of the web-push-libs project, pinned to one version. We use it to encrypt and sign, and
send with our own `fetch`. Reasons on 27 December 2026: a version from November 2026, about 15 million downloads a week, four direct
dependencies (`jws`, `asn1.js`, `http_ece`, `https-proxy-agent`). `@pushforge/builder` and
`@block65/webcrypto-web-push` have fewer dependencies, but each has one maintainer and far fewer users. Writing the
encryption ourselves was rejected. `tests/unit/browser-messages.test.ts` opens a message as a browser would.

## Email delivery

Every message goes through `sendEmail` (`src/lib/email/index.ts`), which applies the rules in
`src/lib/email/delivery-guard.ts`. It also gives every message the one layout of
`src/lib/email/layout.ts`: the words as text and as HTML, why the person got it, and at most one
button to a page of ours.

| `EMAIL_DELIVERY_MODE` | Behaviour |
|---|---|
| `live` | Sends to any address. The default on the production deploy. |
| `allowlist` | Sends only to `EMAIL_ALLOWLIST` (exact addresses or `@domain`); others are held and logged by domain only. The default everywhere else, because preview databases can hold real addresses. |
| `log` | Never sends; logs recipient and subject. The body is logged only under `next dev`, and is the default there when no key is set. |

A message that should be sent and cannot be, because `RESEND_API_KEY` is unset on a deploy,
throws `EmailNotConfiguredError` and is reported once per window; its body is never logged.
Invitation mail and a new email code asked for by hand therefore fail visibly to the user. The
code sent at sign-up and password-reset mail do not: better-auth logs the failure and answers as
usual, so the person has to ask again. The
receipt after a purchase is sent after the fulfilment transaction commits, and a failure there
is logged and swallowed: it never undoes the purchase.

## Email about results and refunds

A final marking, the decision on an appeal and a refund that went out or was refused are also told by email, because the 14 days to appeal
run from the first, and a banned buyer cannot open the site. `queueEventEmail` (`src/lib/event-emails.ts`) queues it in the
transaction of the event, and the next sweep sends it. The key is the row and the moment, so each marking is told once. The
email about a marking says that there is a result and until when it can be appealed, and never the score or the mentor's
words. The one about a refused refund has the reason and how to object in it. A review of a step stays in the app.

It has its own share of `EVENT_DAILY_LIMIT` a day, taken from the reserve of receipts and codes and not from the
reminders, so no number of reminders holds it back. Results go before refunds, and refunds have only `REFUND_DAILY_LIMIT` of that
share, so that a cancelled cohort with many refunds leaves places for the results of the day. If a share is used up, staff are told. Whoever finds no place gets the email on
one of the next days, for 14 days: each day after the event is a new key, and no day follows one on which the email was tried, was in a
daily summary, or was closed because its notice was read.

## Reminder email

These reminders exist: a live class, 45 to 75 minutes before it starts, to every learner with live access
to the cohort; a project kickoff or live defense, a day before, to the learner and the mentor; due dates, listed under "Due dates";
invitations nobody has answered, under "Invitations that wait"; and one question a week after somebody finished a course or
project, whether they would review it (`reviewRequests` in `src/lib/reviews/daily.ts`), at most the share `review` a day and
never to someone who wrote one or could not. "Notify me" has its own section below. They link to our own
page, which checks access, never to the meeting. The mentor's says when the kickoff has no meeting link, and
the daily maintenance run tells staff about such kickoffs in the next 2 days.

Each run of the sweep first asks `src/lib/reminders.ts` which reminders should be out now and stores the
missing ones, with their finished text, in `OutboxEmail`. A row's key is what it is about, the time it
announces and the recipient, so a moved class gets a new reminder. One that its person
has switched off is not stored. Then it sends the waiting rows:

1. **Still wanted?** The same query is asked again for this one person. If the class moved or was
   cancelled, access ended, or the person switched this kind off, the row waits, in case that is undone, until its time
   passes.
2. **Claim.** A compare-and-swap counts the attempt and sets the time of the next one, so two runs at once
   cannot both send it. Claims take turns behind a lock, which keeps the daily count exact.
3. **Send**, outside any transaction, for at most 10 seconds. The idempotency key is made of the row's id and
   the message, so a retry after a timeout is recognised by Resend. After three failures in a row the run
   stops.

| `status` | Meaning | Next |
|---|---|---|
| `PENDING` | Waiting, being sent, or waiting for a retry at `nextAttemptAt` | Any of the others |
| `SENT` | Resend accepted it; `providerRef` is its id | Final |
| `HELD` | The delivery guard kept it back (a practice site) | Final |
| `EXPIRED` | Its time passed and it was never tried | Final |
| `FAILED` | Tried up to five times, or until its time passed; reported to Sentry | Final |

Resend remembers a key for 24 hours, and a CHECK keeps every attempt inside 24 hours, so a retry is never a
second email. The exceptions: if the recipient's address, our sender address or the mail template changes
between an attempt that timed out and its retry, the key differs and both may arrive. A class cancelled in
the instant between the check and the send is still announced.

**A cohort that was moved or cancelled** is told in the app at once and by email with the next sweep
(`src/lib/learning/cohort-notices.ts`). At most `COHORT_DAILY_LIMIT` of these go out a day, so that classes still get their
reminders. Neither the email nor the message in the browser waits for the morning when the next moment somebody would come for
is near: the first class that was called off, or the old or new start. Whoever finds no place gets theirs on one of the next days, for 14 days: each day is a new key, and nobody whose
email was tried before gets another one. A cancelled cohort's email goes to everybody who was in it at that moment, also when
the refund has ended their access since. An email about a move still goes out after the new start, while its reader can ask for a
refund because of it (7 days). What it says about the refund is read when it is queued.

## Due dates

The rules are in [ADR 0024](../decisions/0024-due-dates.md). In-app notices come from the daily job, at 5:30 am
IST. Email comes from the sweep, from 9 am IST until 9 am the next day. At most `PATIENT_DAILY_LIMIT` of them go out a day, so
that a class in the evening still gets its reminder; what is left is tried again after the count starts anew at 5:30 am, but only while its
window is open. What is still waiting at 9 am expires unsent; the notice in the app does not depend on it.

| Who | When | In the app | Email |
|---|---|---|---|
| Student | 7 days before the due date | Yes | No |
| Student | The day before | Yes | Yes |
| Student | The day after, with work still missing | Yes | Yes |
| Mentor | Work is handed in, or everything the mentor reviews is done | Yes, at once | No |
| Mentor | The day before a review is due (2 days after the hand-in) | Yes | Yes |
| Staff | Daily, while a review or a project is late | In the one notice about all that waits | If that notice is unread |

A notice is sent once: its key (`Notification.dedupeKey`) names the project, the date and the stage, so only a date that
moved makes a new one. Its words are not compared and can change. The database allows one notice per person and key, so
two runs at once send one. A daily notice to staff has its kind and the day as its key (`notifyStaffDaily`). None is sent while the student
waits for a review, during a refund request, without a mentor or while a kickoff is owed. The day-after notice is caught up
for a week, the first one until two days before the date.

## Invitations that wait

An invitation of a learner to a college or company gets two reminders, about day 3 and day 10 after it was
sent (`src/lib/enterprise/waiting-invitations.ts`). It goes to the address the organisation typed, which may have no account, so its outbox row
names the invitation instead of a user. None is sent once the invitation is answered, cancelled or
lapsed, its seat or licence has ended, the person is already in the organisation, or somebody used the
link that stops them. Sending an invitation again starts its days again.

- **Share.** At most `INVITATION_DAILY_LIMIT` a day, inside the share of mail that can wait. What finds no room is
  tried on later days: until day 9 for the first and day 13 for the last. A roster larger than that
  leaves some people without a reminder while we are on the free email plan. An invitation made while
  they lasted 72 hours gets none.
- **Links** (`src/lib/enterprise/invitation-links.ts`) are signed and added at the moment of sending, never stored. The one that
  opens the invitation also stops working when the invitation is sent again.
- **Stopping** needs no sign-in: the link opens a page, and only its button, a POST to
  `/api/invitation-reminders`, acts, because link scanners open links; the mail program's own button acts too. It covers this address and this
  organisation for good, later invitations included: those are sent once, when the organisation makes them, without reminders. The answer never depends on whether an account exists.
- **Bounces are not known here.** No Resend webhook is handled, so a bounced address can get the second reminder.

## "Notify me"

Somebody can wait for something that can't be had now, and hears of it once by email. It is not a newsletter. The code is in
`src/lib/interests`, the table is `ProductInterest`.

| What | When the button is there | When the message goes out |
|---|---|---|
| A course | It is published, is not sold at one's own pace and has no open cohort | Either is there |
| A full cohort | Every seat is taken | A seat is free: the first ten in line, and ten more after 24 hours while one still is |
| A project | It says "Coming soon" | It can be bought |

There is no state for a planned course or a cohort that opens later: a draft is never shown to the public, so its course is
waited for instead.

- **Signed in**, one click is enough. The entry is confirmed, because the address is proven.
- **A typed address** gets one question by email and nothing else until its owner opens the link and presses the button. An
  address is asked once in 24 hours at most, and one yes covers everything that waits for an answer, which the page lists, 50
  at a time. After a no the address is left alone while its rows exist.
- **Both emails go through the outbox**, so they come out of the share of reminders and never out of the reserve for codes and
  receipts. Together they have `INTEREST_DAILY_LIMIT` a day, the questions, which any visitor can cause, `QUESTION_DAILY_LIMIT` of
  it. The outbox also keeps the finished words for another try and picks up a send that was cut short. A question is sent
  right after the page has answered (`askNow`); what finds no place or fails goes with a later sweep. One that the delivery
  guard kept back counts as never asked.
- **The answer on the page is the same** for every address, and the question is sent after it, so neither words nor time tell
  whether there is an account.
- **Once.** A message that was tried once is never queued again, and the database allows one row per entry and day, and one
  question per address and day. Two runs at once read the line at one moment (repeatable read), so they pick the same ten.
- **Whose turn it is** goes by when people asked. The ten of 24 hours count from the attempts and what is on its way. Whoever
  is banned, switched it off or has the item by now is passed over before the ten are counted, also when an account has the
  typed address (`tellable`), and is asked about again right before the send.
- **The links** (`src/lib/interests/links.ts`) are signed and name the person (`waiterKey`), not an entry. So every one of them
  reaches everything the person waits for: the page takes back one or all, and the mail program's button takes back all.
- **Deleted by the daily job** (`purgeInterests`): after the message, a day after a no, an unconfirmed address after 3 days,
  everything after 12 months, and entries of a cohort that has started. Never while an email of the entry counts towards a
  limit of the last 24 hours, so taking something back frees no place.
- **The studio and staff see numbers only** (`countWaiting`), on the editor's page of the course or project.

## Limits of reminder email

**Daily limit.** The environment variable `EMAIL_DAILY_LIMIT` says how many emails the plan sends in a UTC day. Without it, it is
100, as on Resend's free plan. Every share in `src/lib/email/shares.ts` is a fixed part of it, so a larger plan needs a new number
and a deploy, and no change of the code. Reminders use at most `DAILY_EMAIL_LIMIT` less `DIRECT_MAIL_RESERVE`; the rest is for results and refunds, and for sign-up, password and receipt
mail, which does not wait in the outbox and is not counted there. When reminders, or results and refunds, reach their share, staff get one
notice a day.

**Adding a reminder.** Write one function in `src/lib/reminders.ts` and list it in `REMINDERS`; the comment
there says what it returns. Give it its kind of notice in `REMINDER_EMAILS` (`src/lib/email/outbox.ts`). No migration is needed.

**Personal data.** Rows are deleted 30 days after their time and with the account. Erasing a person by hand
must delete their `outbox_emails`, `notice_preferences`, `notice_settings` and `product_interests` rows too, the last also by their address
(`product_interests.email`), with the outbox rows of invitations to it,
and overwrite `left_name` and `left_email` in their `memberships`.

## Why Postgres is the queue

No Inngest, QStash or Vercel Queues for now: each would be a second system whose state must be
reconciled with the database, and today's volume does not need it. Every handler is idempotent by
construction (every state change is a compare-and-swap, every ledger entry and invoice has a
unique key), so the provider's retries and the sweeper are both safe. Revisit when the AI
pre-grader planned for Horizon 2 needs durable multi-step runs.

## Transactions

- Interactive transactions use the callback form of `db.$transaction` with the `tx` handle.
- Network calls happen before or after a transaction, never inside one.
- The fulfilment transaction makes many round trips; its timeout is 15 seconds.
- The runtime pool has five connections through Supabase's transaction-mode pooler
  (`src/lib/db.ts`). A caller waits at most 10 seconds for a connection and 40 for a statement
  (`src/lib/db-pool-config.ts`); the server's own limits are set on the database role
  ([Deployment runbook](../deployment/01-deployment-runbook.md), section 1). Session-level features such as advisory locks held across statements and
  `SET` outside a transaction do not work through that pooler.
