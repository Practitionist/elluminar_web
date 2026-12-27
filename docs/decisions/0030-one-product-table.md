# ADR 0030: One product table for courses, projects and plans

- **Status**: Accepted on 2026-12-27 by the owner. The points under "Decided by engineering" wait for the owner.
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [Data model](../start-here/02-data-model.md), [Commerce and ledger](../start-here/04-commerce-and-ledger.md), [0026](0026-consumer-rules-2027.md), [0027](0027-project-versions.md)

## Context

A course, a cohort, a project and a plan were each sold through a column of their own. Prices, carts, orders, coupons, programmes and credit pools all had three or four of them, of which exactly one could be filled. Title, address, status, visibility and category existed once for courses and once for projects. Every new thing to sell would have added a column to six tables, and nothing proved that an order named the right seller or price.

## Decision

- **One `Product` per course, project and plan, with the same id.** It has the type, the seller and what the catalogue shows. What is about teaching, reviewing or access stays on the course, project or plan.
- **A cohort is a variant of its course.** A price, a cart line and an order line name the product and, for a seat, the cohort. A programme is a list of products and is not sold as one.
- **Commerce points at the product, learning at the course or project.** Enrolments, runs, lessons, credentials, discussions and licence scopes did not change.
- **The database proves it.** Type and seller agree by key and never change. A product has exactly one row of its type. An order line's seller sells the product, and its price is the product's and for the same cohort.
- **One save, one transaction, one lock.** Both rows are written together, and the product's row is the lock for both.

**Example.** "Databases" has a price of its own, and its January cohort has another. A seat in January is a line with the course's `productId` and January's `cohortId`. The database refuses that line at the price of the course, and the course at the price of the seat.

## Decided by engineering, waiting for the owner

1. **The price history is written when a transaction ends.** A save can now touch the product and the course. Written at once, the history could have shown a price as on sale for a moment that never existed, and that would change the lowest price of 30 days.
2. **`itemType` is gone from prices, carts and orders.** The type and the cohort say the same. Coupons keep it, because one can be limited to seats.
3. **A price cannot move to another product or cohort.** Orders and the history point at it.

## Rejected

- **Keeping a column per kind.** It works, but the rules above cannot be written as keys.
- **One wide table for courses and projects.** Most columns would be empty for one of them, and every key from learning would have to say which it means.
- **A cohort as its own product.** Its title, status and visibility are its course's, so they would be stored twice and could differ.
- **An own id for the product.** Every address, link and learning record would need a second id for the same thing.

## Consequences

- The name of a course is one join away: `course.product.title`.
- A course's `prices` include those of its cohorts. A query that forgets this shows the wrong price, so all go through `OWN_LIST_PRICE`, and `tests/integration/product-traps.test.ts` checks each place.
- Search has one index over all products and asks for the type.
- Old rows are converted by the migration, and `tests/integration/product-migration.test.ts` replays that. A course or project line without its real seller stops the migration instead of being guessed.

## Revisit when

Something is sold that has neither a course nor a project behind it, such as a bundle, or a cohort needs a seller or a page of its own.

## Sources

Looked at on 27 December 2026. Only software documentation was checked for this record; the Indian and foreign markets were not searched for it.

- Shopify: a variant belongs to a product and has its own price
  ([ProductVariant](https://shopify.dev/docs/api/admin-graphql/latest/objects/ProductVariant)).
- Prisma: a shared table and one table per type, linked by a one-to-one key; the cost is a join
  ([table inheritance](https://www.prisma.io/docs/orm/prisma-schema/data-model/table-inheritance)).
- PostgreSQL: a deferred constraint trigger runs at the end of the transaction, and its WHEN is judged at once
  ([CREATE TRIGGER](https://www.postgresql.org/docs/current/sql-createtrigger.html)).
