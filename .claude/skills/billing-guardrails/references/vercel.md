# Vercel (host)

## Limits

Read 2026-10-17 from [Vercel pricing](https://vercel.com/docs/pricing): Hobby includes 4 hours of
Active CPU, 360 GB-hours of provisioned memory and 1 million invocations; Pro gets a monthly usage
credit and then bills on demand; image transformations include 5K on Hobby, then $0.05 to $0.0812
per 1K, and cache writes $4.00 to $6.40 per million; paid builds cost $0.0035 per CPU minute;
extra Pro seats are $20 a month.

## What bites

- Fluid compute bills Active CPU and provisioned memory, so a slow database round trip keeps
  memory billing while the CPU idles.
- Every preview deployment builds, and each build bills CPU minutes.
- Image optimisation bills per unique transformation.

## Exposure here

The host ([ADR 0002](../../../../docs/decisions/0002-host-on-vercel-mumbai.md)), configured in
`vercel.ts`; no project serves traffic yet. Hobby is non-commercial, so Pro comes before the first
sale. The sweep runs every 15 minutes, about 2,880 invocations in 30 days, plus 30 for daily
maintenance (Hobby allows 5,000 schedule runs a billing period); at 10 minutes on Pro it is about
4,320. Schedules are inactive on previews by default, so previews add builds and page traffic but
no job runs. No ignore rule is set: every pushed branch builds.

## Guardrails

On Pro: Team settings, Billing, Spend Management: set an on-demand budget with the pause-projects
action and email alerts. Skip preview builds for bot branches with an Ignored Build Step.

## Monitor

Dashboard, Usage. Re-check this page against the pricing page before launch.
