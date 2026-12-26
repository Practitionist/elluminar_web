# ADR 0010: Stay on better-auth

- **Status**: Accepted on 2026-11-11 by the owner. Amended on 2026-12-26: upgraded from 1.6 to 1.7 (issue #21).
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

## Amendment: 1.7

`better-auth` is pinned to exactly 1.7.32 in `package.json`, so an upgrade is always a deliberate change.

- **No migration.** The storage changes of 1.7 are in plugins we do not use (SSO, SCIM, OAuth
  provider, device authorisation). Releases 1.7.0 to 1.7.2 also required an `issuer` column on
  accounts; 1.7.3 removed it, so never pin one of those three. A unit test compares the fields the
  library uses with `prisma/schema.prisma` (`tests/unit/auth-config.test.ts`).
- **What the upgrade changed in our code.** Rate-limit storage has only `consume`. Enabling two-factor
  answers with the `method` chosen, and carries the setup address and backup codes only for `totp`;
  no page calls it yet.
- **New addresses are confirmed with a typed code**, using the library's `emailOTP` plugin with every
  other use of it switched off, and with our own check that the account's password comes along.
- **Breached passwords are refused by our own check**, not by the `haveIBeenPwned` plugin, which
  refuses every password while its service is down.

The rules are in [Security](../start-here/06-security.md), "Passwords and new addresses".

## Rejected

- **Switching to a hosted identity vendor (WorkOS, Clerk, Auth0).** Per-connection or
  per-user pricing, a user migration, and no current customer asking for it.
- **Keeping the confirmation link.** Whoever opens it activates the account, even one that a stranger
  created with their address.
- **Upgrading to 1.7 inside the correctness pull request.** Mixes a storage migration with
  security fixes.

## Consequences

- better-auth's own organisation endpoints remain a second write path for members and
  organisations; see `docs/start-here/03-tenancy-and-authorisation.md`.
- The session cookie cache is off, so a role change applies on the next request. It was on when
  this was decided, which delayed one by up to five minutes.

## Revisit when

An enterprise buyer requires SAML or SCIM, or 1.7 stops receiving security fixes.
