# ADR 0033: Three database designs compared, and what we took from each

- **Status**: Accepted on 2026-12-27 by the owner; the points marked (engineering) are ours. **Partly landed.** What is on `dev` and what is still to come is said in each table. The order of the work is in issue #113.
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [Data model](../start-here/02-data-model.md), [0014](0014-single-file-schema-rewrite.md), [0015](0015-organization-and-typed-membership.md), [0016](0016-double-entry-ledger.md), [0018](0018-access-grants.md), [0027](0027-project-versions.md), [0028](0028-buy-and-sell-sides.md), issues #113, #122

## Context

No hosted database exists yet, so this is the cheapest moment to change the design. Two designs were written independently of ours, from a description of the business. We compared all three to find what we had missed, not to pick a winner.

| | Ours | Design O | Design A |
|---|---|---|---|
| Tables | 96 on 27 December 2026 | 110, of which 11 for later | 83, of which 4 for later |
| Has application code | Yes, all of it | No | No |
| Tested by its author | Integration tests on Postgres in CI | 100 scenarios on Postgres 16, with races | A smaller set on an embedded Postgres, without races |
| Style | Strict database, simple locks | Strict database, counters kept by triggers | Very strict: every write serializable, personal fields encrypted |

What the other two say about their own tests was read, not repeated by us.

## What all three share

Where three independent designs agree, we have good evidence. None of this changes:

- One account for each organization. Buying and selling are approved and suspended apart.
- A person is one row, whatever they do. A studio of one teacher is an organization too.
- Access is a list of reasons. Losing one reason never removes another.
- An approved project version never changes, and a student stays on the version that was bought.
- A sale keeps its own price, commission and seller.
- The books are double-entry and final. A correction is a new entry. What an organization owes and what it is owed are two accounts.
- A mentor gets a fixed fee for each completed review, pass or fail.
- One appeal, marked by someone else.
- Several students can never take the last seat: the row is locked first.
- Whole paise and basis points. Accounts are emptied, never deleted.
- The database refuses what would cost money or trust. The application does the work around it.

## The three hierarchies

Only the tables that show the shape are drawn. An arrow reads "has" or "leads to".

**Ours, with the decided changes.** Tables marked * are decided and not on `dev` yet.

```mermaid
flowchart TD
  Person[User] --> Member[Membership: one role]
  Org["Organization: sellStatus, buyStatus"] --> Member
  Org -->|sells| Product["Product *"]
  Product --> Course
  Product --> Project
  Product --> Plan[SubscriptionPlan]
  Course --> Cohort["Cohort: a variant of the course"]
  Course --> Lesson
  Project --> Version[ProjectVersion]
  Version --> Step[ProjectStep]
  Product --> Price
  Product --> Line[OrderItem]
  Person --> Order --> Line
  Org -->|buys| License
  Org --> Program --> ProgramGroup
  License --> Seat[LicenseSeat]
  Line --> Grant[EnrollmentGrant]
  Seat --> Grant
  Grant --> Enrollment
  Line --> Run[ProjectRun]
  Seat --> Run
  Run --> Review[ProjectReview] --> Evidence["Hand-ins the review looked at *"]
  Line --> Books[LedgerTransaction]
  Review --> Books
  Books --> PayoutItem["PayoutItem *"]
  Payout --> PayoutItem
```

**Design O.** Two optional tables say what an organization may do. A programme is a product. Everything that a contract sells hangs under the contract.

```mermaid
flowchart TD
  Person[User] --> Member[OrganizationMember: one row per period]
  Org[Organization] --> Member
  Org --> Buyer[BuyerAccount]
  Org --> Seller[SellerAccount]
  Seller --> Product
  Product --> Course --> CourseRun
  Product --> Version[ProjectVersion] --> Step[ProjectStep]
  Product --> Program["Program items"]
  Product --> Price[ProductPrice]
  Person --> Order --> Line[OrderItem]
  Product --> Line
  Buyer --> Contract
  Seller --> Contract
  Contract --> Seat[ContractSeat]
  Contract --> Import[StudentImport]
  Line --> Grant[AccessGrant]
  Seat --> Grant
  Grant --> Learn["CourseEnrollment, ProjectEnrollment"]
  Learn --> Review[ProjectReview] --> Evidence[ReviewedSubmission]
  Line --> Earning[SellerEarning: one per seller and sale]
  Earning --> Payout
  Review --> MentorEarning --> Payout
  Seller -.->|later| Partnership --> Terms[PartnershipTerms] --> Share[PartnershipShare]
  Terms -.-> Line
```

**Design A.** Everything that is taught is an edition, courses too. What is bought is an offering of an edition. A contract also makes sales.

```mermaid
flowchart TD
  Person --> Member[Membership: one row per period] --> Role[MemberRole: several]
  Org[Organization] --> Member
  Org --> Cap["Capability: BUY, SELL"]
  Org --> Product --> Edition["Edition: frozen, for courses too"]
  Edition --> Lesson
  Edition --> Step
  Edition --> Offering["Offering: cohort or self-paced"]
  Offering --> Price
  Person --> Purchase["Purchase: one seller"] --> Sale
  Org --> Contract["Contract: one seller"] --> Coverage --> Sale
  Contract --> Invitee --> Seat
  Sale --> Allocation[Allocation: one per seller] --> PayoutItem
  Sale --> Access
  Seat --> Access
  Access --> Enrollment --> Run
  Run --> Review --> Evidence
  Review --> PayoutItem
  Payout --> PayoutItem
  Product -.->|later| Agreement --> Partner --> Permission
  Agreement -.->|DealStamp| Sale
```

## Decision: what we take now

| What | From | Why | State |
|---|---|---|---|
| One `Product` for courses, projects and plans. A cohort is a variant of its course, not a product. Programmes are not products | O and A | Price, cart, order, coupon and credit each carry three or four optional links today, and each needs a CHECK. One link removes a class of mistakes. Price history starts empty now, so it is cheap | Decided, not yet landed |
| A payout lists the ledger entries that it pays, and an entry is in one live payout only | A, in our books | Today a payout is one amount. Nobody can see which sales it covers | Decided, not yet landed |
| Sold amounts are final. One order for each click. Each sale keeps the refund rule of its day | O and A | A changed line or a second tab could alter what was agreed | Decided, not yet landed |
| A finished review names the hand-ins it looked at, and an appeal must cover the same | O and A | An appeal of other work is not an appeal | Decided, not yet landed |
| Nobody grades their own homework, and access always belongs to the buyer, checked in the database | O and A | Both were rules of the code only | Decided, not yet landed |
| Buying and selling approved apart | O and A had it too | Confirms [0028](0028-buy-and-sell-sides.md) | On `dev` |

**Example.** Today a price for a course has `courseId`, a price for a project `projectId`, and a price for a plan `planId`. With Product each has `productId`. A price for the March cohort has the course's `productId` and also `cohortId`. So the sale of a cohort can never open the self-paced course by mistake: the line says which variant was sold.

## Rejected, and why

The owner decided the first four rows. The others are (engineering).

| Idea | From | Why not |
|---|---|---|
| Versions of courses | A | A course is corrected often, in small ways. Every spelling fix would need a new version and an approval. Lessons with student work are archived, never deleted. The owner decided that later edits go online at once and onto a list for staff (#48) |
| `BuyerAccount` and `SellerAccount` as tables of their own | O | Two states on the organization do the same with one read ([0028](0028-buy-and-sell-sides.md)). A foreign key could then prove "is a seller", but not "is approved", so a trigger would be needed anyway |
| `SERIALIZABLE` for every write | A | Every caller must repeat its whole transaction when two collide. Our locks on one row already stop the double booking, and integration tests run two requests at once for the paths that matter most |
| Encrypting each personal field | A | Search, sorting and support get harder, and the key lies beside the application. The provider encrypts the disks. A second look when a customer's contract asks for it |
| Counters kept by triggers, such as `seatsTaken` | O | A counter can drift from the rows it counts. We count under the lock. Worth another look only if a count becomes slow |
| Signed amounts instead of debit and credit | O and A | Equal in strength. Ours works and has tests |
| Quiz questions and answers as JSON | A | Breaks our rule of no JSON columns, and one question could no longer be read or counted in SQL |
| One seller for each cart | A | It would split a purchase in two payments. The accountant may still ask for it; then it returns in #24 |
| A receipt table for every command | A | A key on the order, the payment, the refund and the ledger entry already makes each safe to repeat |
| A programme as a product | O and A | We sell programmes only through contracts. A student cannot buy one, so it needs no price or cart |
| Starting again from one of the two | | Both are paper. Ours carries the whole rehearsed path from purchase to certificate |

## What waits, and where

Each of these is a good idea with no use yet. By our own rule a table is added in the pull request that first writes it.

| Idea | From | Where |
|---|---|---|
| Several roles for one person in an organization, and row-level security as a second wall | A (roles), O and A (wall) | #124 |
| One membership row for each period, so that rejoining keeps the history | O and A | #124 |
| A table for a student import and its rows | O and A | #128 |
| One earning row for each seller and sale, and one seller for each contract as an option | O and A | #127 |
| Partnerships with frozen shares, and teaching to the end after a partnership stops | O and A, in two models | #129 |
| Requests about personal data with a deadline, and a list of how long each kind is kept | O (requests), O and A (list) | #51 |
| Each kickoff call as its own row | O and A | #43 |
| Tax rates with dates | O | #24 |
| The reason of a refusal as data | O | #48 |

## Consequences

- The database gets one more table that everything sold hangs on. About 170 files change once, before any real data exists.
- After the clean start, changes are additive only. The ideas that wait were checked for that: each is a new table or a new column, except the membership history, which changes one unique key.
- Two sentences in [0015](0015-organization-and-typed-membership.md) will be out of date when the new role names land. That pull request changes them.
- The two designs are input of one day. They are not kept in the repository, and nobody should build from them.

## Revisit when

A student can buy a programme on their own, a customer's contract demands encrypted fields or a separate database, counting seats becomes slow, or a course needs proof of what exactly was taught on a certain day.
