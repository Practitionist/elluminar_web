# ADR 0029: One table says what each role of an organisation may do

- **Status**: Accepted on 2026-12-27 by the owner. The points under "Decided by engineering" wait for the owner. Amends [0005](0005-authorisation-policy.md) and [0015](0015-organization-and-typed-membership.md).
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [Tenancy and authorisation](../start-here/03-tenancy-and-authorisation.md), [0028](0028-buy-and-sell-sides.md)

## Context

Every page and action listed the roles it allowed, about 45 times, and said separately which side it worked for and whether staff had to approve first. The menu listed nothing, so an instructor saw Earnings, Coupons, Team and Settings and was sent back when clicking them. A question such as "who can see invoices" had no single answer.

## Decision

- **`RIGHTS` in `src/lib/auth/permissions.ts` is the only place that decides.** Each right has a name such as `earnings.view`, the side it works for (selling, buying, or the whole organisation), its roles, and whether staff must approve first.
- **Code names a right, never a role.** `tenantActionClient("prices.set")` for an action, `requireStudioTenant(slug, "earnings.view")` for a page, `roleMay` for a menu entry or a part of a page, `rolesWith` for a query.
- **Rights are what they were before, except one**: only an owner may invite an admin. Changing someone's role was already for owners only.
- **Tests hold it.** `tests/unit/permissions.test.ts` repeats the table for every role and fails when an action or page names no right, when code outside a short list mentions a role, or when a right is not used.

**Example.** Asha is an admin of a studio. She can still invite an instructor. The form no longer offers "Admin" to her, and a request sent without the form is refused with "Only an owner can invite an admin."

## Decided by engineering, waiting for the owner

1. **The studio's menu shows only pages that open for the person.** It uses the same rights as the pages.
2. **An invitation that an admin already sent to a new admin stays valid** until it lapses, within 72 hours. An owner can cancel it.

## Rejected

- **Ranks** (owner above admin above instructor). A future role for finance would see more money and less teaching, which one order cannot say.
- **Rights stored in the database, or chosen by each organisation.** Nobody asked for it, and a wrong row would open something without a review.
- **A second table for platform staff.** Only `ADMIN` has powers today; `isPlatformAdmin` stays the one check.

## Consequences

- A new page or action needs a right first. Adding one means a line in the table and a line in its test.
- A right does not replace the ownership check: the query that uses an id still proves whose it is.
- Platform admins pass every right, as before.

## Revisit when

Teaching and administration become separate roles, `STAFF` gets powers, or an organisation asks for roles of its own.

## Sources

No outside research: the rights are the ones the code already had, and the one change is the owner's decision of 27 December 2026.
