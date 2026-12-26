# ADR 0008: Integration tests run against real Postgres in CI

- **Status**: Accepted on 2026-11-11 by the owner. Landed in pull request old#93.
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [Testing](../start-here/07-testing.md)

## Context

All existing tests are unit tests of pure helpers. No test exercised an action, a webhook,
fulfilment or a refund, which is where every serious defect was found. The owner's machine
cannot run the build, dev server or Playwright.

## Decision

Add a Vitest `integration` project that runs in GitHub Actions against a
`pgvector/pgvector:pg17` service container after `prisma migrate deploy`. Actions are called
directly with the session, Next.js request helpers and email mocked; Razorpay is an in-memory
provider with real signature maths. A fix is accepted when its test fails on `dev` and passes
on the branch.

## Rejected

- **Mocking Prisma.** The rules under test are conditional updates, unique indexes and row
  locks; a mock proves nothing about them.
- **Playwright for these paths.** Slow, needs a running server, and cannot stage races.
- **PGlite or SQLite in-process.** Different engine behaviour for locks and partial indexes.

## Consequences

- CI gains a job with a database service.
- Integration tests are not run locally by default.

## Revisit when

CI time becomes a problem, or a local Postgres workflow is wanted.
