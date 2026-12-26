# ADR 0002: Host on Vercel in Mumbai

- **Status**: Accepted on 2026-11-11 by the owner. Landed on 2026-12-26 (see the update below).
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [System design](../start-here/01-system-design.md), [Deployment runbook](../deployment/01-deployment-runbook.md)

## Context

The application runs on Netlify, whose functions default to Ohio (`cmh`). The database is in
Mumbai (`ap-south-1`). Every query crosses roughly 200 ms each way, a page with several
sequential queries pays that several times, and Razorpay fails a webhook that takes longer
than five seconds. Netlify offers no Mumbai region; the nearest is Singapore, on the Pro plan
only. Next.js on Netlify also depends on an adapter that follows Next.js releases.

## Decision

Move to Vercel with `regions: ['bom1']` on the Pro plan, Fluid compute, configured in
`vercel.ts`. Production tracks `prod`; `dev` is staging. Vercel Cron replaces the Netlify
scheduled function. Environment variables are scoped per environment.

## Rejected

- **Netlify Pro in Singapore.** No migration, but still about 60 to 70 ms per query and the
  adapter dependency remains.
- **Stay as is.** Keeps the latency and the webhook-timeout risk.
- **Self-hosting in Mumbai.** Operations work a solo founder should not take on.

## Consequences

- About a day of migration: configuration, cron, deploy-context detection, Sentry
  environment, auth trusted origins, DNS and the Razorpay webhook URL at cut-over.
- Sub-daily cron needs the Pro plan.
- **Amended 2026-12-26:** Vercel Schedules, which replace the legacy Cron Jobs, run both jobs.
  Hobby allows a run every 15 minutes, so Pro waits until launch.
- `src/lib/db.ts` registers its pool with `attachDatabasePool` from `@vercel/functions`.

## Update 2026-12-26: landed

The Netlify configuration and scheduled functions are removed, and Vercel is the only host.

- Practice runs on Hobby, which is for non-commercial use only; the team moves to Pro before the
  first sale. The sweep runs every 15 minutes on Hobby and every 10 on Pro.
- Each environment gets its own database: the dev Supabase project now, a separate production
  project at launch.
- The deploy context uses `VERCEL_ENV`, so `dev` is a preview like any other branch.
- Previews and `*.vercel.app` addresses are served with `X-Robots-Tag: noindex`.

There is no live site to cut over from. Configuration is in `vercel.ts`; setup is in the
[deployment runbook](../deployment/01-deployment-runbook.md).

## Revisit when

The database moves region, or hosting cost becomes material.
