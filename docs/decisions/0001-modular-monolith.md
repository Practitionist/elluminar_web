# ADR 0001: One Next.js modular monolith

- **Status**: Accepted on 2026-11-11 by the owner.
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [System design](../start-here/01-system-design.md)

## Context

Elluminar is built and run by one person, pre-launch. Pages, server actions, webhooks and
scheduled work already live in one Next.js application over one Postgres database. A review
on 2026-11-11 asked whether the problems found (unenforced trust boundaries, untested money
paths) call for a different architecture.

## Decision

Keep one application and one database. The problems are missing invariants at trust
boundaries, not the shape of the system. Fix them in place.

## Rejected

- **A separate API or worker service.** Adds deployment, auth between services and a network
  hop, and fixes none of the findings.
- **A rewrite on another framework.** The stack is current and working.

## Consequences

- All work shares one deployment and one failure domain.
- Long-running or multi-step background work has no natural home; see ADR 0007.

## Revisit when

A workload appears that cannot run inside a request or a scheduled function: the Horizon 2
AI pre-grader, video processing, or anything needing minutes of compute.
