# Supabase

## Limits

Read 2026-10-17 from [Supabase pricing](https://supabase.com/pricing) and
[billing](https://supabase.com/docs/guides/platform/billing-on-supabase): Free is $0 with a 500 MB
database, and a free project pauses after a week of inactivity. Pro starts at $25 a month with a
$10 compute credit covering one Micro instance, 250 GB egress ($0.09 per GB after), 100 GB storage
($0.021 per GB after) and 100,000 MAU. Compute is Micro $10, Small $15, Medium $60, Large $110,
XL $210 a month. PITR is $100 a month per 7 days. Branching is $0.01344 per branch per hour.

[Cost control](https://supabase.com/docs/guides/platform/cost-control): the spend cap exists only
on Pro; with it on, an item that passes its quota is blocked until the next cycle. It does not
cover compute, branching compute, read replicas, custom domains, extra IOPS, IPv4, log drains or
PITR.

## What bites

- Spend cap on: a Storage or egress overrun blocks that feature (uploads fail) instead of billing.
  Cap off: overage is unbounded.
- A branch left running bills by the hour; compute upgrades and PITR are never capped.
- Direct connections are limited; serverless code must use the pooler.

## Exposure here

- Each environment gets its own project, in Mumbai
  ([ADR 0017](../../../../docs/decisions/0017-new-supabase-project.md)): one for previews, local runs
  and practice, and a separate one for production at launch. All previews share the first, so a
  preview load test spends its compute.
- `src/lib/db.ts` connects through `DATABASE_URL` (the transaction pooler) with a pool of at most
  5 connections per server instance; migrations use `DIRECT_URL`.
- Storage buckets are listed in `docs/deployment/01-deployment-runbook.md`, section 1.

## Guardrails

Organization, Billing, Cost Control: spend cap on (Pro). Set usage alerts on the organization
Usage page. Delete idle branches. Never enable PITR, a larger compute size or a branch without the
owner confirming the monthly line. The Supabase MCP's branch and project tools are set to ask in
`.claude/settings.json`.

## Monitor

Supabase MCP (read-only): `get_advisors`, `get_logs`, `list_tables`, `execute_sql` with a
`SELECT`. Organisation usage and cost are in the console; the project-scoped MCP cannot read them.
