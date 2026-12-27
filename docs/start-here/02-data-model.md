---
title: Data model
type: reference
status: live
last-reviewed: 2026-12-27
---

# Data model

**Status: landed.** This page describes `prisma/schema.prisma` and the baseline migration
`prisma/migrations/0_init/migration.sql`, which the code under `src/` uses. The schema is frozen
from the first real customer data; until then the baseline may still be corrected in place
([ADR 0014](../decisions/0014-single-file-schema-rewrite.md)). It is one file again since 27 December 2026
([ADR 0035](../decisions/0035-one-clean-start.md)).

The schema has 121 models and 114 enums in one file. It is applied to a new, empty Supabase project;
no data is carried over from the old database, which held seed data only.

## Conventions

| Rule | What it looks like | Why |
|---|---|---|
| One file, sectioned | Slash banners in this order: shared enums, identity, organizations, catalog, learning and assessment, projects and mentorship, commerce, ledger, enterprise, credentials and portfolio, community, platform. An enum sits directly below the model that uses it; enums used by several models are at the top. | One place to read; no cross-file relation hunting. |
| UUIDv7 ids | `id String @id @default(uuid(7)) @db.Uuid`; every foreign key is `@db.Uuid`. Two exceptions: `PlatformSettings.id` is the integer 1 and `MentorFeeRate` is keyed by its tier and review kind. | Time-ordered keys index well and sort by creation. Prisma generates the value, so Better Auth runs with id generation turned off. |
| snake_case in Postgres | Every model has `@@map("snake_case_plural")`; every multiword field has `@map("snake_case")`. Prisma names stay camelCase. | Hand-written SQL needs no quoting rules. Better Auth addresses Prisma names, so mapping is invisible to it. |
| `timestamptz(3)` | Every `DateTime` is `@db.Timestamptz(3)`. | Cohort starts, drip release and refund windows are instants, not wall-clock times. |
| No `Json` columns | Structure is rows or typed columns. Long text is `String @db.Text`. Zod parses user input at the edge (`src/lib/validation`). | Constraints and indexes need columns; a JSON blob on a money or access path hides bugs. |
| Money | `BigInt` minor units (paise) in `*Minor` columns plus a `currency` code; rates are `Int` basis points in `*Bps` columns (0 to 10000). Scores are basis points too (`scoreBps`, `finalScoreBps`). | No floats anywhere near money or grades. |
| Delete rules | Money, ledger, credential and audit edges are `ON DELETE RESTRICT`. `SET NULL` only where no CHECK depends on the column. `CASCADE` only for owned children (sections of a course, options of a question). Users are anonymised (`User.erasedAt`), never deleted. | A delete can never silently orphan a payment or rewrite history. |
| Tenant scoping | Tenant-owned rows carry `organizationId` and reference their parent through `(organizationId, parentId)`; the parent has `@@unique([organizationId, id])`. | Postgres rejects a row that points at another tenant's parent. See below. |

Commercial values (commission rates, mentor fees, the GST rate) are not schema defaults. They are
rows in `PlatformSettings` and `MentorFeeRate`, loaded by the seed: value kept in Notion
(Elluminar / Business Model & Pricing).

## Domain map

```mermaid
erDiagram
  User ||--o{ Membership : "belongs via"
  Organization ||--o{ Membership : has
  Organization ||--o{ Invitation : sends
  Organization ||--o{ Product : sells
  Product ||--o| Course : "is"
  Product ||--o| Project : "is"
  Product ||--o| SubscriptionPlan : "is"
  Product ||--o{ Price : "costs"
  Product ||--o{ OrderItem : "sold as"
  Organization ||--o{ Program : runs
  Organization ||--o{ License : buys
  Course ||--o{ CourseSection : has
  CourseSection ||--o{ Lesson : has
  Lesson ||--o| Quiz : "may have"
  Lesson ||--o| CourseAssignment : "may have"
  Course ||--o{ Cohort : "runs as"
  User ||--o{ Enrollment : holds
  Course ||--o{ Enrollment : "studied as"
  Enrollment ||--o{ EnrollmentGrant : "opened by"
  Project ||--o{ ProjectVersion : has
  ProjectVersion ||--o{ ProjectStep : has
  ProjectVersion ||--o{ ProjectRun : "kept by"
  User ||--o{ ProjectRun : runs
  Project ||--o{ ProjectRun : "instantiated as"
  ProjectRun ||--o{ ProjectReview : "reviewed by"
  MentorProfile ||--o{ MentorAssignment : assigned
  User ||--o{ Order : places
  Order ||--o{ OrderItem : contains
  Order ||--o{ Payment : "paid by"
  Payment ||--o{ Refund : "refunded by"
  OrderItem ||--o{ LedgerTransaction : posts
  LedgerTransaction ||--|{ LedgerEntry : "balances"
  LedgerAccount ||--o{ LedgerEntry : records
  License ||--o{ LicenseSeat : "seats"
  Program ||--o{ ProgramGroup : "runs as"
  ProgramGroup ||--o{ ProgramEnrollment : enrols
  User ||--o{ Credential : earns
```

## Models by domain

| Domain | Models |
|---|---|
| Identity (Better Auth) | User, Session, Account, Verification, TwoFactor |
| Organizations | Organization, OrgSocialLink, Membership, Invitation |
| Catalog | Category, Product, Course, CourseInstructor, CourseSection, Lesson, LessonResource, Cohort |
| Learning and assessment | Enrollment, EnrollmentGrant, LessonProgress, LiveSession, Quiz, QuizQuestion, QuizOption, QuizAttempt, QuizAnswer, QuizAnswerSelection, CourseAssignment, AssignmentSubmission, SubmissionFile |
| Projects and mentorship | Project, ProjectVersion, ProjectStep, ProjectRun, ProjectDayCredit, MentorAssignment, StepSubmission, Rubric, RubricCriterion, RubricLevel, ProjectReview, ReviewedSubmission, RubricScore, VerdictAppeal, MentorProfile |
| Commerce | Price, PricePeriod, Cart, CartItem, Coupon, CouponScopeItem, CouponRedemption, Order, OrderItem, Payment, Refund, ExternalRefund, PaymentDispute, SubscriptionPlan, PlanProviderRef, Subscription, SubscriptionCredit, Invoice, InvoiceLine, InvoiceSeries, Proforma |
| Ledger | LedgerAccount, LedgerTransaction, LedgerEntry, Payout, PayoutItem |
| Enterprise | Program, ProgramItem, ProgramGroup, License, LicenseScopeItem, PoolRedemption, LicenseSeat, ProgramEnrollment, ReportExport |
| Credentials and portfolio | CertificateTemplate, Credential, PortfolioProfile, PortfolioLink, PortfolioItem, PortfolioHeldAddress |
| Community | DiscussionThread, DiscussionPost, Chat, ChatMember, ChatMessage, ChatReport, ChatBlock, ChatAccount, ProductInterest, ProductReview, ProductReviewVersion, ProductReviewReport |
| Platform | MediaAsset, VideoAsset, WebhookEvent, Notification, NoticePreference, NoticeSettings, BrowserSubscription, BrowserMessage, OutboxEmail, ContentDecision, OrganizationDecision, ContentChange, Complaint, PrivacyRequest, AuditLog, AuditLogChange, AuditRequestContext, NoticeVersion, ConsentRecord, FeatureFlag, PlatformSettings, MentorFeeRate |

## Identity, organizations and roles

There are two role systems, and only two:

- **Platform role**: `User.role` is the enum `PlatformRole` (`USER`, `STAFF`, `ADMIN`). Better
  Auth's admin plugin reads and writes it.
- **Organization role**: `Membership.role` is the enum `OrganizationRole` (`ORG_OWNER`, `ORG_ADMIN`,
  `ORG_INSTRUCTOR`, `ORG_STUDENT`), one role per membership, with a `status` (`ACTIVE`, `SUSPENDED`,
  `REMOVED`). What each role may do is the permission table in `src/lib/auth/permissions.ts`, not a rank order.
  An `ORG_STUDENT` is someone the organization brings in to learn. Screens never show these names: the
  words are in `ORGANIZATION_ROLE_LABEL` (`src/lib/auth/roles.ts`).

`Organization` is the tenant. `type` says what it calls itself (a studio, a company or a college) and
decides nothing but wording. What it may do is `sellStatus` and `buyStatus` (`NONE`, `PENDING`,
`APPROVED`, `SUSPENDED`), which staff approve one by one, and `status` (`APPLIED`, `IN_REVIEW`,
`APPROVED`, `SUSPENDED`, `CLOSED`) is the account as a whole
([ADR 0028](../decisions/0028-buy-and-sell-sides.md)). The row also holds billing
and GST details. It replaces both Better Auth's `organization` table and the old `Tenant`. Better
Auth's organization plugin is not installed, so there is no vendor endpoint that can create
members or organizations: every write goes through the application's own actions.

`Invitation` stores only `tokenHash` (SHA-256 of the emailed token), a `role` and a
`status`. At most one `PENDING` invitation exists per organization and lower-cased email. `movedToUserId`
is the account that had the address and changed its own; `remindersStoppedAt` ends reminders to it.

The platform has an organization of its own (`isPlatform`, at most one), which sells our courses and projects
([ADR 0028](../decisions/0028-buy-and-sell-sides.md)). Its money is not owed to anybody, so the ledger books it to the
`PLATFORM` owner, not to that organization.

## Tenant scoping in the database

Every tenant-owned child carries `organizationId` and references its parent through the pair.
For example, `Lesson` references `Course` through `(organizationId, courseId)`, and its section
through `(courseId, sectionId)`, so a lesson can belong only to a section of its own course,
which belongs to its own organization. Quiz, QuizQuestion, CourseAssignment, LessonResource, Cohort,
ProjectVersion, ProjectStep, ProjectRun, Enrollment, ProgramItem, ProgramGroup, ProgramEnrollment,
LicenseScopeItem, LicenseSeat and PoolRedemption follow the same pattern.

On an `Enrollment` and a `ProjectRun` the column is called `sellerOrganizationId`: the studio that sells the course or
project, never the student's college. A licence, a seat and a program enrollment carry the buyer's `organizationId`.

Two links deliberately cross tenants and are plain foreign keys: a program may include courses and
projects of another organization (`ProgramItem.productId`; for now only the platform's,
`src/lib/enterprise/contract-items.ts`), and a credit-pool
licence may be spent on any organization's catalog (`PoolRedemption.productId`).

The database stops a cross-tenant reference; it does not decide who may act. Every action must
still prove the caller's scope in its `where` (see
[Tenancy and authorisation](03-tenancy-and-authorisation.md)).

Other links that must agree are composite too: a lesson's video and files, a live session's cohort and
recording, the picture of a course or project, a report's group, a step submission's step and run, a
review's assignment and session, a thread's accepted answer, and a credential's learner. A project may
use a platform rubric (no organization) or its own organization's, and a course, project or program a
certificate template likewise. A foreign key cannot say that, so a trigger checks it.

## Products

A `Product` is what is sold and what the catalogue lists: a course, a project or a plan
([ADR 0030](../decisions/0030-one-product-table.md)). It has the same id as its `Course`, `Project` or
`SubscriptionPlan`, so an id never has to be translated.

| On the product | On the course, project or plan |
|---|---|
| Type, seller, title, slug, summary (the line under the title), status, visibility, category, tags, picture, date of publication, who made it, and for a project the version on sale | Everything about teaching, reviewing and access: level, tier, tech stack, self-paced switch, instructors, author, certificate, refund settings, what a plan includes |

- **A cohort is a variant of its course.** A price, a cart line and an order line have a `productId` and, for a seat, a
  `cohortId`. The price of a seat is therefore one of the course's prices: read the course's own through `OWN_LIST_PRICE`
  (`src/lib/commerce/list-price.ts`), which leaves the cohorts out.
- **A programme is not a product.** It is a list of products.
- **Commerce points at the product; learning points at the course or project.** Prices, carts, orders, coupon scopes,
  programme items and credit redemptions have a `productId`. Enrolments, lessons, cohorts, runs, credentials,
  discussions and licence scopes keep their `courseId` or `projectId`.
- **One save writes both rows in one transaction.** Whoever reads one and then changes or decides takes the product's lock
  first (`lockProduct` in `src/lib/product.ts`). Every change of a project's own fields also moves `Product.updatedAt`, because staff
  approve what they read by that moment.
- **A plan** has no seller. Its code is its slug, and it can be bought while its status is PUBLISHED.

For example, "Databases" is a course at one price, with a January cohort at another. Meera's cart line has the course's
`productId` and January's `cohortId`. She pays the price of the seat and gets January, not the self-paced course. A
coupon for "Databases" covers both.

## Who teaches a course and who wrote a project

`Product.createdById` only says who typed a course or project in. `CourseInstructor` (course, person, position) says who teaches
the course, and `Project.authorId` who wrote the project. A course can have several instructors. A project has one
author, because one person writes a brief; a table like the course's can be added if that changes. A cohort has no list
of its own: it shows its course's, and the host of a class is on `LiveSession.hostId`.

Both reach the person through `(organizationId, userId)` of `Membership`, so the database refuses anyone who was never in
that studio. A membership is never deleted, only marked `REMOVED`, so the record stays when someone leaves.

Being named gives no rights and no money; the money goes to the studio. A share per person would be a basis-points column on
`CourseInstructor` and on `Project`; neither exists. When a name is shown is in
[Tenancy and authorisation](03-tenancy-and-authorisation.md#who-is-named-on-a-course-or-project).

## Access to a course

`Enrollment` is a learner's record on a course: progress and completion. It gives no access by
itself. Each row in `EnrollmentGrant` is one reason the learner may open it: a purchase, a
subscription, a licence, a programme, a free enrolment or a staff decision. Access exists while any
grant is live (started, not expired, not revoked), and ending one source revokes only its own grant.
A revoked grant is final; buying again adds a row. `src/lib/learning/access-grants.ts` is the only
writer ([ADR 0018](../decisions/0018-access-grants.md)).

For example, Ravi has "SQL for Analysts" through his employer's licence and also buys it. He then
gets a refund. His purchase grant ends, his licence grant does not, and he keeps the course and his
progress.

A `ProjectRun` is a run and has exactly one source. A run paid for by a licence names it in
`licenseId`, directly or through a programme seat. When the seat is revoked, or the licence is
cancelled or expires, `endLicensedAccess` (`src/lib/enterprise/licensed-access.ts`) revokes the
licence's grants and withdraws its unfinished runs, with their open reviews and booked calls.
Finished runs and credentials stay.

**A run without a mentor.** No column records a vacancy. A run is vacant when it has started, is not
finished and has no open `PRIMARY` `MentorAssignment`; the vacancy began when the last one ended
(`unassignedAt`). `vacantSince` in `src/lib/learning/project-runs.ts` is the only reader of that rule.
Suspending a mentor ends their assignments on unfinished runs, so a suspended mentor never hides a
vacancy. Why a mentor left is in the audit row of the run (`project.mentor.unassigned`,
`project.mentor.replaced`).

Audit rows never change, so those written before the rename of 28 December 2026 still say `ProjectInstance` as
their `entityType`. A query for a run's rows uses `RUN_ENTITY_TYPES` (`src/lib/learning/project-runs.ts`), which has both.

For example, Arjun reviews two of Meera's checkpoints and then stops answering on 1 March. Staff take
him off that day and assign Tara on 4 March. Arjun's assignment ends on 1 March with his two reviews and
fees unchanged, Tara's starts with the current fee rates, the review that was waiting becomes hers, and
Meera's due date moves by three days.

**Steps, marking guides and what a run keeps.** A step is a `ProjectStep`. With `isReviewCheckpoint` a mentor
reviews it; otherwise the student ticks it off. The brief, the steps, the marking guide (`Rubric`) and the number
of reviews together are a `ProjectVersion`. Once `approvedAt` is set, the database refuses any change to them.

- A project has at most one open version, its newest. Its author writes it (`versionToEdit` starts the next one from
  the approved one), `submittedAt` says that it waits for staff, and an edit clears that again.
- Staff approve exactly the version they read. That puts it on sale: `Product.publishedVersionId`. The version
  before it stays on sale until then. The project itself is never IN_REVIEW.
- An order item and a run point at their version, and a run keeps it. A hand-in names the version of both its run
  and its step, so it cannot be for a step of another version.
- Title and summary are on the product, tier, tech stack and duration on the project
  ([ADR 0027](../decisions/0027-project-versions.md) says why).

A `StepSubmission` is IN_REVIEW, APPROVED or CHANGES_REQUESTED when it has a review of its own.
SUBMITTED means that it has none: a self-check that is done, or work that waits for the final marking.

No run from before these columns exists outside demo and test databases: there is no hosted database yet
([ADR 0017](../decisions/0017-new-supabase-project.md)).

For example, Meera starts a project with steps A and B and 2 reviews. A week later its author adds step C,
changes the weights and includes 3 reviews: version 2. Meera still has version 1, with A and B, the old weights and
2 reviews. So does someone who buys while staff read version 2. Someone who buys after they approve it gets A, B and C.

## Reviews and verdicts

- A review has a decision exactly when it is COMPLETED, and only one its kind allows: APPROVED or
  CHANGES_REQUESTED for a checkpoint, PASS or FAIL for the final review and the defense.
- A completed review and its scores can never be edited or deleted. Scores are written first, then
  the review completes.
- A completed human review names its reviewer and `MentorAssignment`, which carries the agreed fees.
  A completed defense also names the call it was held in. That call says HELD and is with the same mentor, and the review
  says why. A repeated defense supersedes the one before it.
- An appeal is a new review with `supersedesReviewId`, and each review can be superseded once. The
  current verdict is the one nothing supersedes (`currentVerdictWhere`). A second mark
  (`secondMarkOfId`) is by someone else and is never the verdict itself. The application
  writes a superseding final marking in two cases: staff allowed one more after a FAIL and new work, or
  they accepted a student's appeal (`VerdictAppeal`). No screen writes a second mark yet.
- `ReviewedSubmission` says which hand-ins a completed review was about: the one of a step review, or the latest of each
  step the mentor marks. It is written before the review completes and is final with it. The marking after an accepted
  appeal must be about exactly the hand-ins of the one it replaces. A marking from before the table has rows only where
  each step had been handed in once; without rows the page says nothing and that comparison is skipped.
- A final marking has a score for every criterion of the run's own guide; one left out is missing, never
  zero. `overallScoreBps` in `src/lib/learning/marking.ts` computes the result from the weights.
- A review is due 3 days after the hand-in (`ProjectReview.dueAt`), and the final marking 3 days after the last
  step a mentor reviews was done (`ProjectRun.finalMarkingDueAt`, because its row is written only when it is given). Both are
  null while the run has no mentor.
- `ProjectRun.dueAt` moves for the student's one extension, for time staff add and for days the student had to
  wait. Each time is a `ProjectDayCredit` with its reason, its days and whose click it was, and that table alone decides
  what was given already: one extension per run, and each waited day once per reason. A day waited for two reasons has
  two rows and moves the date once, so sum the days with `daysGivenBack` and not in SQL. A new date for a project
  that has not started is not a credit ([ADR 0024](../decisions/0024-due-dates.md)).

## Credentials

A credential copies the holder's name, the title and the issuer when it is issued, and public pages
print the copy. A source has one unrevoked credential at a time. Refunding a purchase revokes a
certificate earned only through it, and buying the course again issues a new one with a new code;
a certificate revoked for any other reason is replaced only when someone asks for it.

Staff take one back for cheating at `/admin/accounts`, with a reason that the person reads (`revokeReason`) and the public page never
shows, and can give the same one back (`src/lib/credentials/staff-revoke.ts`). The public page, the scores and the portfolio follow from `revokedAt`,
as with a refund. Because the result itself is in doubt, more goes than with a refund (`TAKEN_BACK_WHERE` in `revoke.ts`): a review no longer says "passed",
and the work completes no programme. A programme's certificate is a row of its own and is taken back by itself. If the purchase was refunded meanwhile, giving back
only changes the reason to the refund.

Every passed project gets a credential, whatever `Project.certificateEnabled` says, and
`issueProjectCredential` refuses a run that has not passed. The pass commits first; the daily job issues
one that failed. Public pages read a credential only through `loadPublicCredential`, which holds the list
of what may be shown ([ADR 0022](../decisions/0022-public-credential-and-appeals.md)).

## Portfolio

A person's page at `/p/[slug]` is a `PortfolioProfile` with up to five links and the certificates they chose, in their order.
A passed project is on it through its certificate, so a revoked one leaves the page by itself, and the editor does not offer
it again. `writeItems` in `src/actions/portfolio.ts` proves each choice in the statement that writes it.

- **Who sees it.** `PRIVATE` is the default. `UNLISTED` and `PUBLIC` open it to anyone with the address, and need the person's
  yes (`PORTFOLIO_PUBLIC`), which is written and taken back together with the visibility. `inSearch` is a second switch, off by
  default and only for a `PUBLIC` page: without it the page asks search engines not to list it and is not in the sitemap.
- **One reader.** `src/lib/portfolio/public-view.ts` holds the list of what may be shown. For a hidden page, a banned or an erased
  person and an unknown address it gives the same answer, so the page is the same 404.
- **An address that was given up** goes to `PortfolioHeldAddress` for 365 days if others could open it. CVs and profiles still
  point to it, and their readers would take its next owner for the person they looked for. Only a keyed hash of it is stored. It does not redirect, its last owner
  can take it back, and a person holds at most three. The portfolio is written first and the held addresses are read after
  that: the unique index then makes the next owner wait for whoever is giving the address up.
- **Staff can hide one page** at `/admin/portfolios` for a reason from the list of reviews that fits a page. Reports come in through
  the complaints form. Hiding works whatever its person changes at that moment; allowing needs the page as staff saw it. Staff can allow it again at any time, and it then has the visibility it had
  before. Its person can't share it alone: a change of the page (`reworkedAt`) asks staff to look again.
- **The switch** `portfolio` at `/admin/flags` is off until the words are approved: no menu entry, no editor, no public page.

## Ledger

The ledger is double-entry. A `LedgerTransaction` records one business event (a sale, a refund, a
mentor fee, a payout) under a unique, required `idempotencyKey`, so a retried webhook posts
nothing twice. Its `LedgerEntry` rows each debit or credit one `LedgerAccount` with a positive
amount. At commit, a deferred constraint trigger requires at least two entries, debits equal to
credits, and every account in the transaction's currency. Transactions and entries cannot be
updated or deleted; a correction is a new transaction.

Accounts form a small chart, one per owner, kind and currency:

| Owner | Kinds |
|---|---|
| `PLATFORM` | `GATEWAY_CLEARING`, `PLATFORM_REVENUE`, `TAX_PAYABLE`, `REFUNDS_PAYABLE`, `TAX_DEDUCTED` |
| `ORGANIZATION`, `MENTOR` | `EARNINGS_PAYABLE` |
| `USER` | `CREDIT` |

There is no cached balance column. A balance is the sum of an account's entries. A payout lists the
entries it pays, chosen under a row lock on the account. How each event posts is in
[Commerce and ledger](04-commerce-and-ledger.md).

## Invariants and what enforces them

Unique and partial-unique indexes on plain columns are declared in `prisma/schema.prisma` (Prisma's
`partialIndexes` preview). Everything else is in the "Hand-written invariants" section of
`prisma/migrations/0_init/migration.sql` or of a later migration, and `tests/integration/schema.test.ts` and
`schema-rules.test.ts` assert it.

| Invariant | Enforced by |
|---|---|
| One enrollment per user, course and cohort, with a NULL cohort counted as a value | Unique index `enrollments_user_id_course_id_cohort_id_key` with `NULLS NOT DISTINCT` (SQL) |
| An access grant names exactly what its source is, one open grant per source, and a revoked one is final | `enrollment_grants_reference_matches_source`, `enrollment_grants_window_and_end` (SQL), partial uniques `enrollment_grants_open_*_key` (schema), triggers `enrollment_grants_*` (SQL) |
| A portfolio shows only its person's own certificates, at most 50, and at most 5 links, all of them web addresses; only a public one is in search engines | Composite foreign key of `portfolio_items` (schema), `portfolio_items_values_valid`, `portfolio_links_values_valid`, `portfolio_profiles_in_search_only_public` (SQL) |
| One unrevoked credential per course (per user), per project run, per program enrollment | Partial uniques `credentials_one_per_*_key` (schema) |
| One run per order item, and one unwithdrawn run per program enrollment and project | Unique on `orderItemId`, partial unique `project_runs_one_per_program_project_key` (schema) |
| A finished project run has a completion date and a result, and one opened again has neither | `project_runs_result_matches_status` (SQL) |
| Completed lesson progress, taken and revoked seats, paid orders, received payments, paid payouts, processed refunds and answered invitations have their dates | `lesson_progress_completed_has_date`, `license_seats_status_matches_dates`, `orders_paid_has_date`, `payments_captured_has_date`, `payouts_paid_has_date`, `refunds_processed_has_date`, `invitations_answer_matches_status` (SQL) |
| An approved project version, its steps and its guide never change, and neither does the version of a run | Triggers `project_versions_frozen`, `project_steps_guard`, `rubrics_guard`, `rubric_criteria_guard`, `rubric_levels_guard`, `project_runs_version_immutable` (SQL) |
| Only an approved version is on sale, sold or started, and only one of the same project; a published project has one | Triggers `*_version_approved`, `projects_on_sale_has_version`, `order_items_version_matches_type` (SQL), composite foreign keys (schema) |
| One open row of changes per course, project or organisation; a decision of staff is about one item and has a reason; so has every decision about an organisation but an approval, and only a refused refund has one | Partial uniques `content_changes_one_open_per_*_key` (schema), `content_changes_at_most_one_item`, `content_changes_has_kinds`, `content_changes_seen_by_someone`, `content_decisions_exactly_one_item`, `content_decisions_has_reason`, `organization_decisions_say_why`, `refunds_only_a_refusal_has_a_reason` (SQL) |
| One open version per project, with 2 to 10 reviews | Partial unique `project_versions_one_open_key` (schema), `project_versions_values_valid` (SQL) |
| Work is handed in to a step of the run's own version | Two composite foreign keys on `StepSubmission` (schema) |
| An organization sells or buys, and not both for now. A row inserted without either gets it from its type and status | `organizations_has_a_side`, `organizations_one_side_for_now`, trigger `organizations_fill_sides` (SQL) |
| At most one organization is the platform's own, it sells, and its legal details are only in `platform_settings` | Partial unique `organizations_one_platform_key` (schema), `organizations_platform_sells`, `organizations_platform_details_in_settings` (SQL) |
| One active primary mentor per project run | Partial unique `mentor_assignments_one_active_primary_key` (schema) |
| One original PASS or FAIL verdict per run for final review and for defense; each review superseded and second-marked at most once | Partial unique `project_reviews_one_original_verdict_key`, uniques `project_reviews_superseded_once_key` and `project_reviews_second_marked_once_key` (schema) |
| Nobody reviews their own project, a reviewer is the mentor of the assignment, and a marking whose appeal was accepted is replaced by a different reviewer | Triggers `mentor_assignments_guard`, `project_reviews_guard` (SQL) |
| What a completed review was about never changes and belongs to its run; after an accepted appeal it is the same work | Composite foreign keys (schema), triggers `reviewed_submissions_guard`, `project_reviews_guard` (SQL) |
| A completed step review or final marking names the hand-ins it looked at, when there were any | Trigger `project_reviews_need_evidence` (SQL) |
| A decided defense rests on a call that was held by the same mentor, says why, and is the only one of that call | Triggers `project_reviews_guard`, `project_reviews_need_evidence`, `live_sessions_call_guard` (SQL), partial unique `project_reviews_one_defense_per_call_key` (schema) |
| One review per person and product, with exactly one proof, which is an enrollment or run of the same person and the same product | Unique on `(userId, productId)` and two foreign keys through three ids (schema), `product_reviews_exactly_one_proof` (SQL) |
| A review has 1 to 5 stars and 20 to 2,000 characters; a deleted one has no text, answer or name; one taken down has its reason, time and person; "Passed" is only about a project | `product_reviews_*` CHECKs (SQL) |
| Nobody grades their own homework | CHECK `assignment_submissions_graded_by_someone_else` (SQL) |
| An access grant or project run that names an order line belongs to the buyer of that order, and none of them changes its person | Triggers `enrollment_grants_order_line_of_learner`, `project_runs_order_line_of_learner`, `orders_buyer_immutable`, `order_items_order_immutable`, `enrollments_learner_immutable` (SQL) |
| One appeal per final marking, only of a FAIL; a decided one never changes and none is deleted | Unique on `projectReviewId` (schema), `verdict_appeals_decision_complete`, triggers `verdict_appeals_*` (SQL) |
| A review's decision matches its kind and status; a completed one is final | `project_reviews_*` CHECKs, triggers `project_reviews_guard` and `rubric_scores_guard` (SQL) |
| Every ledger transaction names what its kind is about, and nothing else | `ledger_transactions_links_match_kind` (SQL) |
| One mentor fee per completed review, and one ledger transaction per credit-pool redemption | Partial unique `ledger_transactions_one_mentor_fee_per_review_key`, unique on `poolRedemptionId` (schema) |
| One live refund per order item. PROCESSED counts as live, because an item is refunded once, whole or by half. A FAILED one is owed until `failure_closed_at`, which only a FAILED one can have (`refunds_only_failed_closed`) | Partial unique `refunds_open_per_order_item_key` (schema) |
| The live refunds of a payment never exceed it | Trigger `refunds_within_paid_amount`, under the payment's row lock (SQL) |
| A dispute has one row, its final status, settlement and payment never change, a staff finding names who, when and why, and it is never deleted | Unique on `(provider, providerDisputeRef)` (schema), `payment_disputes_*` CHECKs and triggers (SQL) |
| A paid payout carries a bank reference, once per account, in the account's currency | `payouts_reference_present` (SQL), unique on `(accountId, providerRef)`, composite foreign key (schema) |
| A prepared or paid payout is the sum of its live lines, a failed or cancelled one has none, a line is its entry's amount, and a paid, failed or cancelled payout is final | Deferred constraint triggers `payouts_add_up`, `payout_items_add_up`, triggers `payout_items_only_released`, `payouts_final` (SQL) |
| A ledger entry is in one live payout, of its own account | Partial unique `payout_items_one_live_per_entry_key`, two composite foreign keys (schema) |
| A buyer's request key makes one order | Unique on `(userId, requestKey)` (schema) |
| A sold line never changes once its order is paid, except its delivery status and refund date | Trigger `order_items_frozen_once_paid` (SQL) |
| Gateway money says whether it is test or live | `*_mode_matches_provider` CHECKs (SQL) |
| An order's total is its subtotal less discount, and an item's split adds up | `orders_total_adds_up`, `order_items_total_adds_up` (SQL) |
| One payment row per provider order and per provider payment | Uniques on `(provider, providerOrderRef)` and `(provider, providerPaymentRef)` (schema) |
| One invoice per payment and per order, one credit note per refund, per lost dispute and per payment taken back | Uniques on `refundId` and `disputeId`, partial uniques `invoices_one_per_payment_key`, `invoices_one_per_order_key`, `invoices_credit_per_reversal_key` (schema) |
| An invoice is for exactly one order, subscription or licence and matches its payment; without a supplier GSTIN it carries no tax, with one its split matches the two states; its number has at most 16 characters; once issued it only gains its payment, and the credit note of a failed refund a void date | `invoices_*` CHECKs, trigger `invoices_guard` (SQL) |
| A proforma has a number no invoice can have, shows GST only with a supplier GSTIN, and once issued can only be cancelled and note its emails; one is open per licence | `proformas_*` CHECKs, trigger `proformas_guard` (SQL), partial unique `proformas_one_open_per_license_key` (schema) |
| Income tax is deducted only from a contract payment recorded by hand, and our bank account is whole or absent | `payments_tax_deducted_on_contracts`, `platform_settings_bank_complete` (SQL) |
| A licence has only what its kind uses, names a programme of its own organisation, and has a start time once active; a free trial has no value, and one runs per organisation | `licenses_*` CHECKs (SQL), composite foreign key, partial unique `licenses_one_running_trial_key` (schema) |
| A payment taken back says who, when and why, and was a contract payment recorded by hand | `payments_reversal_complete` (SQL) |
| GST is on only when the supplier's registration is complete | `platform_settings_registered_is_complete` (SQL) |
| One active cart per signed-in user | Partial unique `carts_one_active_per_user_key` (schema) |
| One live (trialing, active, past-due or paused) subscription per user | Partial unique `subscriptions_one_live_per_user_key` (schema) |
| A product is exactly one course, project or plan with the same id and seller, and neither its type nor its seller changes | Composite foreign keys (schema), `*_product_type_fixed`, `products_seller_matches_type`, deferred triggers `products_have_their_row` and `*_leave_no_product`, trigger `products_identity_immutable` (SQL) |
| A course's or project's picture always has words that say what it shows, for people who can't see it | `products_picture_has_alt` (SQL) |
| No two products of one kind and studio share an address, and no two plans a code | Unique on `(organizationId, type, slug)` (schema, `NULLS NOT DISTINCT` in SQL) |
| A cohort on a price, cart line or order line is one of that course's | Composite foreign keys to `cohorts` (schema), `*_cohort_only_on_course` (SQL) |
| An order line's seller sells its product, and its price is that product's, for the same cohort | Composite foreign keys (schema), `order_items_seller_matches_type`, trigger `order_items_price_matches_cohort` (SQL) |
| One active price per product, cohort, currency, region, interval and mentor level, NULLs counted as values; a price never moves to something else | `prices_one_active_key` (schema, recreated `NULLS NOT DISTINCT` in SQL), trigger `prices_target_immutable` (SQL) |
| One credit-pool redemption per licence, person and product | Unique on `(licenseId, userId, productId)` (schema) |
| Every change of a price, and of whether its item is on sale, is kept, whoever makes it, with one row per transaction, and is final; a price with a history cannot be deleted | Deferred triggers `prices_record_period` and `*_record_price_periods` write `price_periods`, triggers `price_periods_*` refuse a change (SQL); the foreign key is `RESTRICT` (schema) |
| A complaint's status agrees with its dates, its answer and who closed it | `complaints_status_matches_facts`, `complaints_email_lower_case` (SQL) |
| A request about personal data is open once per person and kind; only an erasure waits, is held up or empties anything, and it says why; a finished one has its date and its outcome | Partial unique `privacy_requests_one_open_key` (schema), `privacy_requests_*` CHECKs (SQL) |
| One account per email, stored in lower case; coupon codes are unique ignoring capitals | Unique on `email` (schema), `users_email_lower_case`, `coupons_code_ci_key` (SQL) |
| One pending invitation per organization and email, stored in lower case | Partial unique `invitations_pending_per_org_email_key` (schema), `invitations_email_lower_case` (SQL) |
| One unclaimed seat invite per licence and email, stored in lower case | Partial unique `license_seats_invited_email_key` (schema), `license_seats_invite_email_lower_case` (SQL) |
| An organization keeps both the name and the email of someone who left, or neither | `memberships_left_name_with_email` (SQL) |
| One ledger account per owner, kind and currency | `ledger_accounts_*_key` (SQL) |
| A programme item and a redemption are never a plan, and a coupon scope row names what its kind says | `program_items_no_plan`, `pool_redemptions_no_plan`, `coupon_scope_items_target_matches_kind` (SQL) |
| A credential's source matches its kind | `credentials_source_matches_kind` (SQL) |
| Exactly one parent or owner: submission files, payments, subscriptions | `*_exactly_one_*` CHECKs (SQL) |
| A project run names exactly what its source is | `project_runs_reference_matches_source` (SQL) |
| A live session has the target its purpose needs, ends after it starts, and has a web link when it is external | `live_sessions_*` CHECKs (SQL) |
| A call with a mentor is a row that never moves and is never deleted, one planned at a time per project and purpose, in one chain; its outcome has a time and a person and is final, except that a report can be corrected | Partial uniques `live_sessions_one_planned_call_key` and `live_sessions_one_first_call_key`, unique `live_sessions_call_replaced_once_key` (schema), `live_sessions_call_*` CHECKs, trigger `live_sessions_call_guard` (SQL) |
| A kickoff link is an https address, and only a kickoff with a time has an outcome | `mentor_assignments_kickoff_link`, `project_runs_kickoff_outcome_has_time` (SQL) |
| A lesson with learner history cannot be deleted; the studio archives it (`archivedAt`) | `RESTRICT` from `lesson_progress`, quiz attempts and submissions (schema) |
| An upload is for one lesson or one class, and one at a time for each. Only a class of a cohort can be recorded, only when it was announced as recorded, and its recording needs the check of who is in it | Checks `video_assets_one_target`, `live_sessions_recording_only_of_cohort_class`, `live_sessions_recording_announced_and_checked` |
| Notices and consent answers are never changed; recording consent is per session, and what an organization can see is per organization | Triggers `notice_versions_immutable`, `consent_records_immutable`, CHECKs `consent_records_session_matches_purpose`, `consent_records_organization_matches_purpose` (SQL) |
| A ledger account's owner matches its kind | `ledger_accounts_owner_matches_kind` (SQL) |
| Money amounts are non-negative (refunds, ledger entries, payouts and licence draws strictly positive); basis points are 0 to 10000; cart quantities are positive; currency codes are three upper-case letters | `*_amounts_nonnegative`, `*_amount_positive`, `*_bps_range`, `cart_items_quantity_positive`, `*_currency_format` CHECKs (SQL) |
| A ledger transaction balances, has two or more entries and stays in one currency | Deferred constraint triggers `ledger_txn_balanced`, `ledger_entry_balanced` (SQL) |
| Ledger and audit rows are append-only; entries are written only in the database transaction that inserted their ledger transaction | Triggers `ledger_*_immutable`, `audit_logs_immutable`, `audit_log_changes_immutable`, `ledger_entries_open_transaction_only` (SQL) |
| Tables whose rows are final also refuse `TRUNCATE` | Triggers `*_no_truncate` (SQL) |
| A ledger account never changes owner, kind or currency and is never deleted | Trigger `ledger_accounts_identity_immutable` (SQL) |
| An instructor of a course and the author of a project have, or had, a membership in its studio; a person is an instructor of a course once | Composite foreign keys to `memberships`, unique `(course_id, user_id)` (schema) |
| A lesson belongs to a section of its own course, in its own organization | Composite foreign keys (schema) |
| An outbox email is unique per kind, subject, time and recipient, and is only tried within 24 hours | Uniques on `outbox_emails` (schema), `outbox_emails_useful_within_a_day` (SQL) |
| An outbox email goes to an account, to an invitation's address or to somebody who waits for an item, and only to one of them | `outbox_emails_exactly_one_recipient` (SQL) |
| Quiet hours have both ends or none, and last at most 16 hours. A daily summary goes to an account and is no line of another | `notice_settings_quiet_hours_valid`, `outbox_emails_summary_is_alone` (SQL) |
| A browser is allowed once per session and goes with it; its address starts with https; a message is stored once per browser and key, and a reminder in it names all of what it is about or nothing | Uniques and cascades on `browser_subscriptions` and `browser_messages` (schema), `browser_subscriptions_https_only`, `browser_messages_own_page`, `browser_messages_reminder_complete`, `browser_messages_attempts_recorded` (SQL) |
| One entry per account or address and item that somebody waits for, with "no cohort" counted as a value; an address is lower case, only an address is asked to confirm, and one question or message is stored per address or entry and day | `product_interests_one_per_user_key`, `product_interests_one_per_email_key` (schema, recreated `NULLS NOT DISTINCT` in SQL), `outbox_emails_one_per_interest_key` (schema), `product_interests_*` CHECKs (SQL) |
| The Supabase Data API can read and write nothing | Row-level security on every table with no policies; `REVOKE` from `anon`, `authenticated` and `service_role`, including default privileges; function execution revoked from `PUBLIC`; every function pins `search_path` (SQL) |

## Dropped in the rewrite

These tables existed in the old schema and are gone. Each returns, designed again, in the pull
request that first uses it.

| Tables | Why dropped | Where it returns |
|---|---|---|
| MentorOffering, MentorBooking | Mentor booking belongs to the sibling product | Not planned |
| DigitalProduct, Bundle, BundleItem | Closed in the product direction | Not planned |
| PaymentAgreement | Income-share agreements closed | Not planned |
| ProjectInstanceCollaborator, Waitlist | The free funnel was closed | Not planned |
| Pod, PodMember, Announcement, PostVote, CatalogReview | Never used | Horizon 2 to 3 if the community bet is taken |
| XpEvent, UserStreak, Badge, UserBadge | Read but never written; gamification is P2 | old#102 (gamification, P2) |
| DeviceToken, NotificationPreference | No native app; preferences unused | Preferences are back as NoticePreference (issue #54) |
| AiWallet, AiCreditPack, AiUsageEvent, AiConversation, AiMessage | Horizon 2 hypothesis | Horizon 2 |
| SandboxSession, UserProviderIdentity | Written only by the removed Fermion integration ([decision 0032](../decisions/0032-uploaded-video.md)) | Not planned |
| DefenseSession | Defense was modelled three ways; it is now `ProjectReview(kind = DEFENSE)` plus `LiveSession(purpose = DEFENSE)` | Not needed |
| IntegrityFlag, ProctorRecord, PeerReviewTask, LiveAttendance | Horizon 3 hypotheses | Horizon 3 |
| TalentBookmark, MentorEndorsement | Horizon 4 hypotheses | Horizon 4 |
| ReferralCode, Referral | Never used | Growth work, if taken |
| IdempotencyKey | Misleading: idempotency is the ledger key and provider keys | Not needed |
| Team, TeamMember, OrganizationRole, Member, Better Auth `organization` and `invitation`, Tenant | Better Auth's organization plugin is removed; Organization, Membership and Invitation replace them | Replaced |
| SsoProvider | The half-built SSO registration is removed | old#97 (enterprise SSO, OIDC) |
| PayoutAccount (was `Tenant.payoutDetails` JSON), MentorAvailabilityWindow (was `MentorProfile.availability` JSON) | No writer yet; a table is added in the pull request that first writes it | First-payout KYC work; mentor onboarding |
| PlatformConfig | Untyped key-value JSON | Replaced by `PlatformSettings` and `MentorFeeRate` |

Columns with no reader were dropped too: tenant subdomain and custom domain, SEO JSON, trailer
video, held-out evaluation config, partner tenant, AI review metadata, cached rating and purchase
counters, `talentOptIn` and talent preferences, notification channels, and gift-claim columns
(gifting is a GitHub issue).

## Database access from outside the application

Supabase exposes the `public` schema through an auto-generated Data API. The application does not
use it. Every table has row-level security enabled with no policies and the API roles hold no
grants, so the Data API can read and write nothing. Prisma connects as the table owner and is
unaffected. `0_init` applies this, and a later migration that adds a table must enable row-level
security in the same migration; the schema integration test fails if it does not. See
[Security](06-security.md).
