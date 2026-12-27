# ADR 0028: Selling and buying are two sides of an organisation, each with its own approval

- **Status**: Accepted on 2026-12-27 by the owner. The points under "Decided by engineering" wait for the owner. Amends [0015](0015-organization-and-typed-membership.md) and [0005](0005-authorisation-policy.md).
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [Tenancy and authorisation](../start-here/03-tenancy-and-authorisation.md), [Data model](../start-here/02-data-model.md), [Product direction](../product/01-product-direction.md)

## Context

An organisation's type decided what it could do: a studio sold, a college or company bought. A college that wants to sell its own courses had no way to do it, and one approval covered everything an organisation did.

## Decision

- **One organisation is one account.** Studio, college or company is only a label. There are no studios inside an organisation. A programme is a list of courses and projects picked from its own and from the catalogue.
- **Two sides, each with a state.** `sellStatus` and `buyStatus` are `NONE`, `PENDING`, `APPROVED` or `SUSPENDED`. Approving a seller is not approving a buyer, and one side can be suspended while the other goes on.
- **The account keeps its `status`.** A side works only while the account and the side are both APPROVED, so one switch still turns everything off. Staff decide about a side and the account follows (`accountStatusFor`): approved while a side is, applied while one only waits, suspended when neither is left.
- **One place says what this means**: `src/lib/auth/tenant-access.ts`. No guard, query or page asks for the type, except for wording and to choose the side when someone applies.
- **Both sides at once are refused for now**, by one CHECK, `organizations_one_side_for_now`. An owner or admin also counts as a teacher and sees marks, while the notice that a college's students accept says its administrators do not. The rule is dropped when those roles are separate.
- **Every organisation has at least one side** (`organizations_has_a_side`). The platform's own is an ordinary seller and must have the selling side (`organizations_platform_sells`).

**Example.** Riverside College buys. Later it asks to sell too: `sellStatus` becomes PENDING while its contracts go on. If staff suspend its selling a year later, its courses leave the catalogue and its students keep their seats. Today the database refuses the first of these steps.

## Decided by engineering, waiting for the owner

1. **Someone who belongs to an organisation can open their own**, of any kind, from the same page. The limit on how many one person may own is unchanged.
2. **The staff page lists every organisation**, those that wait first. Until now an approved one was not on it, so an approved seller could not be suspended there.

## Rejected

- **Two yes/no columns.** They cannot say that a side waits for staff or was suspended, so the one approval would still cover both.
- **A table with a row per side.** There are two sides, and every catalogue query would need a join.
- **Removing `status`.** The team, invitations, documents and closing belong to the account, not to a side.
- **Reading the side from the type in code.** A new kind of organisation would change every check again.

## Consequences

- An INSERT that names no side gets the one that goes with its type and status (trigger `organizations_fill_sides`). Demo data and SQL by hand stay valid, but a caller that forgets the side is not told.
- Existing organisations keep what they could do. CLOSED becomes a suspended side; the account stays CLOSED.
- An item that an organisation without a selling side had published is no longer listed or sold. Only platform staff could have made one.
- `approvedAt` and `approvedById` belong to the account's last approval. Who decided about each side, and when, is in the audit log.

## Revisit when

Teaching and administration are separate roles, an organisation asks for both sides, or staff need to see the history of a side outside the audit log.

## Sources

Looked at on 27 December 2026: India first, then abroad, then software documentation.

- India: no clear standard for one account that both buys and sells was found. SWAYAM treats host institution and parent
  institution as roles ([2021 regulations](https://www.ugc.gov.in/pdfnews/2727945_SWAYAM-Regulations-2021.pdf), seen only as
  an excerpt).
- Abroad: Shopify Collective lets one store be supplier and retailer
  ([suppliers](https://help.shopify.com/en/manual/online-sales-channels/shopify-collective/suppliers/installation)). Faire
  asks for separate accounts ([support page](https://www.faire.com/support/articles/36788720475419)).
- Software: Stripe gives one account several configurations, each with its own capabilities
  ([Accounts v2](https://docs.stripe.com/connect/accounts-v2)).
- Not known: whether Indian colleges want to sell courses on a platform like this one. The plan for both sides is #122.
