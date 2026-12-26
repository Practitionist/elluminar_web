# ADR 0004: Tenant isolation by ownership predicate, not per-request row-level security

- **Status**: Accepted on 2026-11-11 by the owner. Landed in pull request old#93.
- **Date**: 2026-11-11
- **Amended by**: [0015](0015-organization-and-typed-membership.md) (tenant-owned children now reference their parent through composite foreign keys that include the organisation)
- **Author**: Platform engineering
- **Related**: [Tenancy and authorisation](../start-here/03-tenancy-and-authorisation.md), issue old#89

## Context

Tenants share one database. Only top-level rows carry `tenantId`; sections, lessons, quizzes
and similar children reach their tenant through a parent. Several actions checked the parent
and then wrote the child by a bare caller-supplied id, which let any account holder edit or
delete another tenant's content.

## Decision

Every caller-supplied id is proven in the statement that uses it: the `where` carries the
ownership chain and the code checks one row changed. An ESLint rule flags bare-id writes in
`src/actions/**`; a test asserts every export there is a registered action; integration tests
call each tenant-scoped action with another tenant's ids.

## Rejected

- **Per-request row-level security with a tenant setting.** Requires wrapping every Prisma
  query in a transaction to scope the setting, which conflicts with the 22 existing
  transactions and with the transaction-mode pooler. High risk of a silent leak if one path
  forgets.
- **A repository layer with a lint ban on importing the database client elsewhere.** 86 files
  import it. Moving queries is churn and adds no predicate by itself.
- **Adding `tenantId` to every child table.** A restructure of a frozen schema for what a
  relation filter already expresses.

## Consequences

- Safety depends on discipline plus the lint rule and tests, not on the database.
- Admin actions that legitimately write by bare id carry a lint exemption with a reason.

## Revisit when

A customer contract requires database-enforced isolation, or a second cross-tenant bug gets
past the lint rule and tests.
