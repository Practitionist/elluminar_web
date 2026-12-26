# Upstash Redis

## Limits

Read 2026-10-17 from [Upstash Redis pricing](https://upstash.com/pricing/redis): Free is 500K
commands a month, 250 MB and 10 GB bandwidth; pay-as-you-go is $0.20 per 100K commands; a monthly
budget applies to pay-as-you-go only, emails at 70 and 90 percent, and rate-limits the database
when reached. The page does not say what Free does at 500K; the sibling repository observed every
command refused with `ERR max requests limit exceeded` on 2026-09-21.

## What bites

- Every REST call is a billed command.
- At the cap or the budget the database refuses commands; everything that depends on it fails at
  once.

## Exposure here

- Redis holds rate-limit counters only: better-auth's (`src/lib/auth/rate-limit-storage.ts`, two
  commands per request to an auth endpoint) and the server actions' (`src/lib/rate-limit.ts`).
- Sessions and verification tokens are kept in Postgres, so a refused Redis does not sign anyone
  out.
- When Redis is unset, slow or refusing commands, auth endpoints are counted in per-instance
  memory and server actions are let through. Both are reported to Sentry, throttled.

## Guardrails

Upstash console, Database, Details: pay-as-you-go with a monthly budget sized to bound an
incident (the amount is the owner's, kept in Notion). Give previews their own database if QA
traffic grows.

## Monitor

Upstash console, Database, Usage (daily commands and cost).
