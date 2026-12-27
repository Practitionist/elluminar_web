---
title: System design
type: explanation
status: live
last-reviewed: 2026-12-27
---

# System design

**Status:** describes the code on `dev`, the schema rewrite included. Decisions that have not
landed are marked *Decided, not yet landed* and link to their record.

## Shape

Elluminar is one Next.js application: a modular monolith. Pages, server actions, webhooks and
scheduled work all run in the same deployment and talk to one Postgres database. There is no
separate API service, queue or worker ([ADR 0001](../decisions/0001-modular-monolith.md)).

```mermaid
flowchart LR
    B[Browser] --> P[src/proxy.ts<br/>session-cookie presence check]
    P --> R[App Router pages and layouts<br/>guards in src/lib/auth/session.ts]
    B --> A[Server actions<br/>clients in src/lib/safe-action.ts]
    RZ[Razorpay] --> W[/api/webhooks/razorpay/]
    VH[Cloudflare Stream] --> WF[/api/webhooks/video/]
    B -->|uploads and plays video| VH
    CR[Scheduler] --> C[/api/cron/maintenance/]
    R & A & W & C --> L[src/lib domain modules]
    L --> DB[(Supabase Postgres<br/>Mumbai)]
    L --> ST[Supabase Storage]
    L --> EXT[Razorpay · Resend · Cloudflare Stream]
    A --> RD[(Upstash Redis<br/>rate limits)]
```

## Stack

| Concern | Choice | Where |
|---|---|---|
| Framework | Next.js 16 App Router, React 19, server actions through `next-safe-action` | `src/app`, `src/actions`, `src/lib/safe-action.ts` |
| Database | Supabase Postgres 17, region `ap-south-1` | `src/lib/db.ts` |
| ORM | Prisma 7 with `@prisma/adapter-pg`, one schema file (107 models), a baseline migration and additive ones, client generated under `src/generated/` (gitignored) | `prisma/schema.prisma`, `prisma/migrations/0_init/migration.sql` |
| Auth | better-auth 1.7: email and password (a new address is confirmed with a 6-digit code), Google, admin, two-factor. No organization or SSO plugin; organisations and memberships are our own tables ([ADR 0015](../decisions/0015-organization-and-typed-membership.md)) | `src/lib/auth/` |
| Payments | Razorpay behind a `PaymentProvider` interface | `src/lib/payments/` |
| Email | Resend, plain text | `src/lib/email/` |
| Files | Supabase Storage with the service-role key and presigned uploads | `src/lib/storage.ts` |
| Uploaded video | Cloudflare Stream behind a `VideoHost` interface ([ADR 0032](../decisions/0032-uploaded-video.md)); off without keys | `src/lib/video/` |
| Rate limiting | Counters in Upstash Redis, for auth endpoints and for server actions; nothing else is kept there | `src/lib/auth/rate-limit-storage.ts`, `src/lib/rate-limit.ts` |
| Observability | Sentry: errors, logs, traces, replay with consent, cron monitors | `sentry.*.config.ts`, `src/lib/sentry-env.ts`, `src/lib/sentry-privacy.ts` |
| Validation | Zod 4; environment through `@t3-oss/env-nextjs` | `src/env.ts`, `src/lib/validation/` |
| Hosting | Vercel, functions in Mumbai (`bom1`) ([ADR 0002](../decisions/0002-host-on-vercel-mumbai.md)) | `vercel.ts`, `next.config.ts` |

## Surfaces

| Route group | Who | Guard |
|---|---|---|
| `(marketing)`, `(storefront)` | Public | none, but only approved organisations are shown; a private item needs membership or access (`src/lib/catalog-visibility.ts`) |
| `(auth)`, `onboarding` | Signing in or up | none / `requireUser` |
| `(learn)` | Learners | `requireUser` plus course entitlement |
| `(studio)/studio/[tenantSlug]` | Studios | `requireStudioTenant` (membership, selling side, status, role) |
| `(org)/org/[tenantSlug]` | Companies and colleges | `requireOrgTenant` |
| `(mentor)` | Vetted mentors | `requireUser` plus mentor assignment |
| `(admin)` | Platform staff | `requirePlatformAdmin` |
| `api/calendar/[kind]/[id]` | Calendar file for a class, kickoff or live defense | signed in, and the access rule is part of the read (`src/lib/learning/calendar-access.ts`) |
| `join/kickoff/[id]` | Redirects to a kickoff's meeting link | signed in; the link is read only with the access and time rule (`src/lib/learning/kickoff-call.ts`) |
| `join/defense/[id]` | Redirects to a live defense's meeting link | the same rule (`src/lib/learning/defense-call.ts`) |
| `join/[id]` | Redirects to a class's meeting link | signed in; the link is read only with the access and time rule (`src/lib/learning/live-access.ts`) |
| `api/health` | Uptime checks | none; answers 200 or 503 without details |
| `api/webhooks/*`, `api/cron/*` | Vendors, scheduler | signature or bearer secret; every route fails closed when its secret is unset |

Guards and their gaps are described in
[Tenancy and authorisation](03-tenancy-and-authorisation.md).

## Layering

Intended flow: route or action → domain module in `src/lib/<domain>` → Prisma.

What the code does today:

- There is no data-access layer. Pages, actions and domain modules all call the Prisma client
  directly: roughly 140 calls in `src/app`, 430 in `src/actions`, 160 in `src/lib`.
- One layering wrinkle remains: `src/lib/learning/enrollment.ts` and
  `src/lib/commerce/amounts.ts` import `ActionError` from the action layer. Razorpay event
  handling and cart resolution now live in `src/lib/commerce/`.

We are **not** introducing a repository layer ([ADR 0004](../decisions/0004-tenant-isolation.md)).
Moving queries does not make them safe. The rule that matters is the ownership predicate in
[AGENTS.md](../../AGENTS.md), enforced by lint and tests.

## Environments

| Environment | Branch | Database |
|---|---|---|
| Production | `prod` | its own Supabase project from launch; the dev project while practising |
| Staging | `dev` (a Vercel preview) | the dev project |
| Pull-request previews | any | the dev project |
| Local development | any | the dev project, or a local Postgres |

Each environment gets its own database: the dev Supabase project in `ap-south-1` now, built from
the single baseline migration `prisma/migrations/0_init/migration.sql`
([ADR 0017](../decisions/0017-new-supabase-project.md)), and a separate production project at
launch ([ADR 0003](../decisions/0003-database-and-data-api.md), old#107).

Compute runs in Mumbai (`bom1`), next to the database.

## Dependencies installed but not imported

`@tanstack/react-table`, `@dnd-kit/*`, `date-fns`. Remove them when the features that would use them land or
are dropped.
