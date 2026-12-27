# ADR 0005: One authorisation policy; tenant status as a capability; no preview bypass

- **Status**: Accepted on 2026-11-11 by the owner. Landed in pull request old#93.
- **Date**: 2026-11-11
- **Amended by**: [0015](0015-organization-and-typed-membership.md) (roles are a typed `Membership`; Better Auth's organization plugin is dropped), [0029](0029-permission-table.md) (a guard names a right, not a list of roles)
- **Author**: Platform engineering
- **Related**: [Tenancy and authorisation](../start-here/03-tenancy-and-authorisation.md), issue old#89

## Context

Guards live in layouts, pages and action clients and had drifted: tenant status was never
checked, admin pages relied on their layout, the admin action client spelled the admin check
differently, and deploy previews (including the `dev` branch) let any signed-in user past
role and membership checks against the shared database. better-auth access-control statements
are configured but never consulted.

## Decision

- Policy functions return a decision. Pages turn a denial into a redirect, actions into an
  error. Both use the same functions.
- Tenant status is a parameter: applicants may draft; SUSPENDED and ARCHIVED are blocked
  everywhere; selling, publishing and payouts require APPROVED.
- Every page calls its own guard with the roles it needs.
- The preview bypass is deleted. Dashboards are reviewed with seeded accounts, one per role,
  on a non-production database.
- `isPlatformAdmin` is the only admin predicate.

## Rejected

- **A policy library (CASL, OpenFGA, Cerbos).** Four organisation roles and three platform
  roles do not justify one.
- **Blanket status enforcement in the tenant guard.** Would lock applicants out of drafting,
  which is intended behaviour.
- **Keeping the preview bypass behind a password.** Still one mistake away from exposing
  admin screens over real data.

## Consequences

- The unused better-auth access-control statements remain. Follow-up: either drive the role
  lists from them or delete them.
- Reviewing a preview now needs a seeded account.

## Revisit when

Roles multiply (teams, per-course permissions), or an enterprise customer needs custom
roles.
