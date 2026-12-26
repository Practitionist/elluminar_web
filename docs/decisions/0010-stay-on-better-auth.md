# ADR 0010: Stay on better-auth 1.6

- **Status**: Accepted on 2026-11-11 by the owner.
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [Tenancy and authorisation](../start-here/03-tenancy-and-authorisation.md), pull request old#79

## Context

Authentication uses better-auth 1.6 with the organisation, admin, SSO and two-factor plugins.
Version 1.7 (August 2026) changes storage for SSO, SAML and SCIM and requires a migration. An
auth and SSO pull request (old#79) has been open since August.

## Decision

Stay on better-auth and on 1.6 for now. Treat the 1.7 upgrade as its own task after the
correctness work. From old#79 keep the account page, the welcome flow and OIDC sign-in; defer
SAML and SCIM until a customer needs them.

## Rejected

- **Switching to a hosted identity vendor (WorkOS, Clerk, Auth0).** Per-connection or
  per-user pricing, a user migration, and no current customer asking for it.
- **Upgrading to 1.7 inside the correctness pull request.** Mixes a storage migration with
  security fixes.

## Consequences

- better-auth's own organisation endpoints remain a second write path for members and
  organisations; see `docs/start-here/03-tenancy-and-authorisation.md`.
- The session cookie cache is off, so a role change applies on the next request. It was on when
  this was decided, which delayed one by up to five minutes.

## Revisit when

An enterprise buyer requires SAML or SCIM, or 1.6 stops receiving security fixes.
