# Resend

## Limits

Read 2026-10-17 from [resend.com/pricing](https://resend.com/pricing): Free is 3,000 emails a
month and 100 a day; Pro is $20 a month for 50,000 (or $35 for 100,000), with no daily limit and
overage at $0.90 per 1,000.

## What bites

- The free plan blocks rather than bills: past 100 in a day, sends fail.
- A retry after a failure that actually went out is a second send.
- Bounces and complaints hurt the sending domain's reputation.

## Exposure here

- Every send goes through `src/lib/email/index.ts`. Without `RESEND_API_KEY` a deploy throws and
  reports to Sentry; only a developer's machine writes the message to the console. A failed send is
  reported to Sentry.
- Sent at once: sign-up and email-change codes and password reset (`src/lib/auth/index.ts`),
  account mail (`src/actions/account.ts`), invitations (`src/lib/auth/organizations.ts`), order mail
  (`src/lib/commerce/fulfillment.ts`), proformas (`src/lib/commerce/proformas.ts`), complaints
  (`src/lib/complaints/mail.ts`) and staff notices (`src/lib/observability/staff-notice.ts`).
- Reminders wait in an outbox that the sweep sends (`src/lib/email/outbox.ts`). It limits itself and
  leaves `DIRECT_MAIL_RESERVE` of the daily allowance, `EMAIL_DAILY_LIMIT`, to other mail. Mail sent at once has no such
  limit, so a large roster import can still use up the day.

## Guardrails

Resend dashboard, Usage: check the daily count before any bulk send. Move off the free plan
before launch traffic; the trigger is the owner's, kept in Notion (Elluminar / Infrastructure &
Vendors).

## Monitor

Resend dashboard, Usage and the sending log.
