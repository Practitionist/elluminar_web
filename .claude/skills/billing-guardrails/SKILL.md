---
name: billing-guardrails
description: Avoiding surprise or runaway vendor bills and quota outages across GitHub Actions, Vercel, Supabase, Upstash Redis, Sentry, Resend and Razorpay fees. Use when the user says "surprise bill", "billing", "quota", "spending limit", "free tier", "overage", "budget", "minutes exhausted", "usage cap", "hard cap", "cost", or when adding a scheduled job, a polling endpoint, a Sentry integration or capture, a Redis call, an email send, a CI workflow or job, a preview-deploy change, or any new vendor dependency.
---

# Billing guardrails

How this repo avoids paying for, or being blocked by, a vendor meter. Each vendor has a short
reference: the published limits, what bites, where this repo is exposed (verified in code), the
console guardrail to set, and how to see usage.

**Which plan each account is on, and what it costs:** value kept in Notion (Elluminar /
Infrastructure & Vendors). Do not write plan prices or invoices here.

**Figures.** Vendor limits and prices below were read from the vendor's own page on 2026-10-17
and recorded in the sibling Familiarise repository; each reference names the page. They change:
re-read the page before quoting a number in a decision. A figure with no source has been left
out. Anything marked INFERRED is a deduction, not a published fact.

## Vendor references

| Vendor | Read | When the meter runs out |
|---|---|---|
| GitHub Actions | [github-actions](references/github-actions.md) | Jobs are blocked; CI and every merge gate stop |
| Vercel (host) | [vercel](references/vercel.md) | Pro bills on demand past its credit; a spend budget can pause projects |
| Supabase | [supabase](references/supabase.md) | With the spend cap on, the item is blocked; compute and PITR are never capped |
| Upstash Redis | [upstash](references/upstash.md) | Commands are refused at the cap or the budget |
| Sentry | [sentry](references/sentry.md) | Errors are silently dropped (HTTP 429 on the error item only) |
| Resend | [resend](references/resend.md) | The free plan stops sending at its daily or monthly limit |
| Razorpay | [razorpay](references/razorpay.md) | No quota; every capture and refund has a fee |

## Rules

1. **Price it before adding it.** For a new job, endpoint, integration or workflow, write in the
   pull request body: which meters it touches, how often it runs (a 10-minute cadence is 4,320
   runs in 30 days), what one run costs on each, and what happens at the cap.
2. **Previews spend production quota.** Every preview shares the dev Supabase
   project, and a preview reports to the same Sentry project. A load test or a QA run on
   a preview spends that project's compute and the same error quota.
3. **Silent drops are the dangerous kind.** Sentry drops errors without failing the request;
   know which meter fails silently and watch it.
4. **Report once per run, not once per row.** A sweep that captures one Sentry event per failing
   row can exhaust the error quota in one outage. Use `createRunReporter` and the throttled
   capture helpers in `src/lib/observability/throttled-capture.ts`, as the sweeps, the webhooks
   and the rate limiter do; do not call Sentry's capture functions in a loop.
5. **Fail-open or fail-closed is a billing decision.** When a metered dependency is capped, say
   which way the caller fails. Money paths (checkout, the Razorpay webhook, refunds) must not
   sit behind a cap that fails closed without an alert.
6. **Every guardrail names its enforcer**: a file, a test, or a console setting. If none exists,
   say so.

## Console checklist

GitHub Actions budget above zero with stop-usage; Vercel spend
management with an on-demand budget once on Pro; Supabase spend cap on; Upstash
monthly budget; Sentry spike protection; Resend usage page before any bulk send. Click-paths are
in each reference.

## Before a launch, a load test, and on the first of each month

Run each reference's "Monitor" step and compare with the previous month.
