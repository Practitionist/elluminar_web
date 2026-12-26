# ADR 0007: Postgres is the queue; webhooks process inline

- **Status**: Accepted on 2026-11-11 by the owner. Landed in pull request old#93, including the sweeper.
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [Async and reliability](../start-here/05-async-and-reliability.md)

## Context

Background work today is two webhooks, one daily job and one use of `after()`. Failed webhook
events are counted but never retried, and nothing recovers a refund interrupted between the
provider call and the commit. The question was whether to add a queue or workflow service.

## Decision

- Keep the `WebhookEvent` table as the inbox and process inline, returning a non-2xx status on
  failure so the provider retries.
- Add a sweeper on a short schedule that retries failed and stale events, finishes refunds
  stuck in PROCESSING, and checks recent unpaid orders with the provider before expiry.
- Make every handler idempotent so the provider's retries and the sweeper are both safe.

## Rejected

- **Inngest, Upstash QStash or Workflow, Trigger.dev, Vercel Queues.** Each is a second
  system whose state must agree with the database; sending an event is not atomic with a
  database commit, so an outbox would be needed anyway. Not worth it at this volume.
- **Acknowledge first, process later.** See ADR 0006.

## Consequences

- Recovery latency is the sweeper interval, which needs a paid cron tier.
- There is still no home for work that takes minutes.

## Revisit when

The Horizon 2 AI pre-grader or any multi-step job with external calls is scheduled. Vercel
Workflow is the first candidate once hosting is on Vercel.
