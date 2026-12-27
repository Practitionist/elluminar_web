# ADR 0015: One Organization, a typed Membership, and no Better Auth organization plugin

- **Status**: Accepted on 2026-11-11 by the owner. Landed with the schema rewrite. Amends [0004](0004-tenant-isolation.md) and [0005](0005-authorisation-policy.md).
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Amended by**: [0028](0028-buy-and-sell-sides.md) (what an organisation may do is its selling and buying side, not its `type`). Since migration `20270103000000_role_names` the enum is `OrganizationRole` (`ORG_OWNER`, `ORG_ADMIN`, `ORG_INSTRUCTOR`, `ORG_STUDENT`) and `SUPPORT` is `STAFF`; the names below are the old ones. [0029](0029-permission-table.md) (what each role may do is one table of rights)
- **Related**: [Data model](../start-here/02-data-model.md), [Tenancy and authorisation](../start-here/03-tenancy-and-authorisation.md), [0014](0014-single-file-schema-rewrite.md)

## Context

An "organisation" existed twice. Better Auth's `organization` plugin owned an `organization` table and a `member` table whose `role` was a free string holding comma-separated roles. Our `Tenant` table held the commercial facts (type, status, commission, GSTIN) and was kept in step by an `afterCreateOrganization` hook. Three things went wrong:

- **Vendor write path.** The plugin exposes HTTP endpoints that create organisations, add members and change roles. Anything that bypasses our actions bypasses our guards, so every endpoint had to be found and blocked.
- **Free-string, comma-separated roles.** `parseOrgRoles` split a string. A typo was a valid role that granted nothing; nothing in the database limited the values.
- **Tenant semantics.** The plugin's organisation has no type, no approval status and no ledger. Every rule that mattered (APPROVED to sell, SUSPENDED blocks everything) lived on the other row.

## Decision

- **One `Organization` model** replaces `Tenant` and Better Auth's `organization`. It has `type` (`STUDIO`, `COMPANY`, `COLLEGE`; until 27 December 2026 `CREATOR`, `ENTERPRISE`, `UNIVERSITY`) and `status` (`APPLIED`, `IN_REVIEW`, `APPROVED`, `SUSPENDED`, `CLOSED`), plus the branding and GST fields. The platform itself is not an organisation; it is the `PLATFORM` owner in the ledger.
- **A typed `Membership`** replaces the plugin's `member`: `role` is the enum `MemberRole` (`OWNER`, `ADMIN`, `INSTRUCTOR`, `MEMBER`), `status` is `ACTIVE`, `SUSPENDED` or `REMOVED`, and `(organizationId, userId)` is unique. What a role may do is a permission matrix in `src/lib/auth`, pinned by a unit test, not a rank order.
- **The platform role is an enum on `User`** (`PlatformRole`: `USER`, `SUPPORT`, `ADMIN`), which Better Auth's admin plugin reads and writes.
- **Drop Better Auth's `organization` plugin** (and the SSO plugin; its half-built OIDC registration and `/admin/sso` page are removed, and SSO is rebuilt on typed organisations in issue old#97). Every organisation, member and invitation write goes through our own server actions.
- **Composite foreign keys for tenant-owned children.** A child carries `organizationId` and references its parent through `(organizationId, parentId)`; the parent declares `@@unique([organizationId, id])`. So a `Lesson` can only reach a section of its own course, and Postgres rejects a cross-tenant reference. The two deliberate cross-tenant links (a program including another organisation's course; a credit-pool licence spent on another organisation's catalog) are plain foreign keys.
- `Invitation` stores `tokenHash`, a `kind`, a `role` and a `status`, with at most one pending invitation per organisation and lower-cased email (a partial unique index in the hand-written migration section).

## Rejected

- **Keep the plugin and fix its role column.** The vendor write path remains, and the 1:1 pairing with a commercial table remains.
- **Keep the plugin but disable all its endpoints.** Possible, but we would carry a plugin whose only job is a schema we do not want, and every upgrade would need the block list re-checked.
- **A role table with arbitrary permissions per organisation.** Four roles do not justify it; revisit below.
- **Database-enforced isolation by row-level security with a per-request setting.** Still rejected for the reasons in [0004](0004-tenant-isolation.md).

## Consequences

- **Amends 0004.** Tenant isolation is still the ownership predicate in every statement, but the database now backs it for parent-child links: the composite foreign keys stop a cross-tenant parent reference that a missed `where` would otherwise allow. 0004's rejection of "adding `tenantId` to every child table" no longer applies. It was written about a frozen schema; the rewrite adds `organizationId` to children and makes it part of the key.
- **Amends 0005.** The policy functions read `Membership.role`, `Membership.status`, `Organization.type` and `Organization.status` rather than parsing a string. Tenant status as a capability, the page-and-action guard rule and "`isPlatformAdmin` is the only admin predicate" stand; the role lists no longer come from a comma-separated string.
- The ownership predicate is still mandatory: the database stops a cross-tenant reference, it does not decide who may act.
- Better Auth is upgraded and its configuration trimmed in the following authentication pull request ([0010](0010-stay-on-better-auth.md) is superseded there).

## Revisit when

An enterprise customer needs custom roles, a person must hold two roles in one organisation, or a second kind of tenant needs different lifecycle states.
