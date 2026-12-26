# Sentry

## Limits

Read 2026-10-17 from [sentry.io/pricing](https://sentry.io/pricing/): Developer (free) includes
5,000 errors, 5M spans, 5 GB logs, 50 session replays and 1 cron monitor, with no spend
notifications and no spend cap; Team is $29 a month ($26 billed annually) with 50,000 errors,
spend notifications and a maximum-spend threshold.
[Quotas](https://docs.sentry.io/pricing/quotas/): every accepted error counts; grouping or
resolving an issue does not reduce quota. Spike protection drops events above a baseline-derived
threshold and is enabled per project.

## What bites

- Exhaustion is silent: the error item gets HTTP 429 while sessions and transactions still answer
  200, so dashboards look healthy while new errors vanish. The sibling repository was blind this
  way for four weeks in 2026.
- One outage can spend the month when a failure is captured per request or per row.
- Previews report to the same project and spend the same quota.

## Exposure here

- `src/instrumentation-client.ts` sets the session replay rates (`replaysSessionSampleRate` 0.1,
  `replaysOnErrorSampleRate` 1.0), applied only to visitors who accept all cookies, and `captureConsoleIntegration` for `error`, so every browser
  `console.error` becomes an event. On a plan with 50 replays a month, replay is the first meter
  to run out.
- `tracesSampleRate` is 0.1 in production builds unless `SENTRY_TRACES_SAMPLE_RATE` overrides it
  (client, `sentry.server.config.ts`, `sentry.edge.config.ts`). `enableLogs` is on.
- Reporting is on only in hosted deploy contexts (`src/lib/sentry-env.ts`), tagged `production`,
  `preview` or `development`.
- The daily maintenance job and the money sweep each report to a cron monitor; the free plan
  includes one.

## Guardrails

Settings, Spike Protection: on for the project. Inbound Filters: browser extensions, crawlers and
legacy browsers on. Size replay and console capture to the plan before launch traffic. In code:
capture once per run or step, not per row.

## Monitor

Sentry MCP `find_dropped_events` (rate-limited and discarded counts), and Stats in the console.
