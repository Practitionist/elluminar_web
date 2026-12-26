---
title: Data model
type: reference
status: draft
last-reviewed: 2026-11-12
---

# Data model

**Status: decided, not yet landed.** This page describes the single-file schema proposed for the
schema-rewrite pull request: `prisma/schema.prisma` plus the baseline migration
`prisma/migrations/0_init/migration.sql`. Application code under `src/` still targets the old
multi-file schema until the second step of that pull request migrates it. The old layout
(`prisma/models/`, 111 models, five migrations) is in git history on `dev`.

The schema has 85 models and 88 enums in one file. It is applied to a new, empty Supabase project;
no data is carried over from the old database, which held seed data only.

## Conventions

| Rule | What it looks like | Why |
|---|---|---|
| One file, sectioned | Slash banners in this order: shared enums, identity, organizations, catalog, learning and assessment, projects and mentorship, commerce, ledger, enterprise, credentials and portfolio, community, platform. An enum sits directly below the model that uses it; enums used by several models are at the top. | One place to read; no cross-file relation hunting. |
| UUIDv7 ids | `id String @id @default(uuid(7)) @db.Uuid`; every foreign key is `@db.Uuid`. Two exceptions: `PlatformSettings.id` is the integer 1 and `ProjectTierSetting` is keyed by its tier. | Time-ordered keys index well and sort by creation. Prisma generates the value, so Better Auth runs with id generation turned off. |
| snake_case in Postgres | Every model has `@@map("snake_case_plural")`; every multiword field has `@map("snake_case")`. Prisma names stay camelCase. | Hand-written SQL needs no quoting rules. Better Auth addresses Prisma names, so mapping is invisible to it. |
| `timestamptz(3)` | Every `DateTime` is `@db.Timestamptz(3)`. | Cohort starts, drip release and refund windows are instants, not wall-clock times. |
| No `Json` columns | Structure is rows or typed columns. Long text is `String @db.Text`. Zod parses user input at the edge (`src/lib/validation`). | Constraints and indexes need columns; a JSON blob on a money or access path hides bugs. |
| Money | `BigInt` minor units (paise) in `*Minor` columns plus a `currency` code; rates are `Int` basis points in `*Bps` columns (0 to 10000). Scores are basis points too (`scoreBps`, `finalScoreBps`). | No floats anywhere near money or grades. |
| Delete rules | Money, ledger, credential and audit edges are `ON DELETE RESTRICT`. `SET NULL` only where no CHECK depends on the column. `CASCADE` only for owned children (sections of a course, options of a question). Users are anonymised (`User.erasedAt`), never deleted. | A delete can never silently orphan a payment or rewrite history. |
| Tenant scoping | Tenant-owned rows carry `organizationId` and reference their parent through `(organizationId, parentId)`; the parent has `@@unique([organizationId, id])`. | Postgres rejects a row that points at another tenant's parent. See below. |

Commercial values (commission rates, mentor payout shares, the GST rate) are not schema defaults.
They are rows in `PlatformSettings` and `ProjectTierSetting`, loaded by the seed: value kept in
Notion (Elluminar / Business Model & Pricing).

## Domain map

```mermaid
erDiagram
  User ||--o{ Membership : "belongs via"
  Organization ||--o{ Membership : has
  Organization ||--o{ Invitation : sends
  Organization ||--o{ Course : sells
  Organization ||--o{ Project : sells
  Organization ||--o{ Program : runs
  Organization ||--o{ OrgLicense : buys
  Course ||--o{ CourseSection : has
  CourseSection ||--o{ Lesson : has
  Lesson ||--o| Quiz : "may have"
  Lesson ||--o| Assignment : "may have"
  Course ||--o{ Cohort : "runs as"
  User ||--o{ Enrollment : holds
  Course ||--o{ Enrollment : grants
  Project ||--o{ Milestone : has
  User ||--o{ ProjectInstance : runs
  Project ||--o{ ProjectInstance : "instantiated as"
  ProjectInstance ||--o{ ProjectReview : "reviewed by"
  MentorProfile ||--o{ MentorAssignment : assigned
  User ||--o{ Order : places
  Order ||--o{ OrderItem : contains
  Order ||--o{ Payment : "paid by"
  Payment ||--o{ Refund : "refunded by"
  OrderItem ||--o{ LedgerTransaction : posts
  LedgerTransaction ||--|{ LedgerEntry : "balances"
  LedgerAccount ||--o{ LedgerEntry : records
  OrgLicense ||--o{ LicenseSeat : "seats"
  Program ||--o{ ProgramCohort : "runs as"
  ProgramCohort ||--o{ ProgramEnrollment : enrols
  User ||--o{ Credential : earns
```

## Models by domain

| Domain | Models |
|---|---|
| Identity (Better Auth) | User, Session, Account, Verification, TwoFactor |
| Organizations | Organization, OrgSocialLink, Membership, Invitation |
| Catalog | Category, Course, CourseSection, Lesson, LessonResource, Cohort |
| Learning and assessment | Enrollment, LessonProgress, LiveSession, Quiz, QuizQuestion, QuizOption, QuizAttempt, QuizAnswer, QuizAnswerSelection, Assignment, AssignmentSubmission, SubmissionFile |
| Projects and mentorship | Project, Milestone, MilestoneDeliverable, ProjectInstance, MentorAssignment, MilestoneSubmission, Rubric, RubricCriterion, RubricLevel, ProjectReview, RubricScore, MentorProfile |
| Commerce | Price, Cart, CartItem, Coupon, CouponScopeItem, CouponRedemption, Order, OrderItem, Payment, Refund, SubscriptionPlan, PlanProviderRef, Subscription, SubscriptionCredit, Invoice, InvoiceLine, InvoiceSeries |
| Ledger | LedgerAccount, LedgerTransaction, LedgerEntry, Payout |
| Enterprise | Program, ProgramItem, ProgramCohort, OrgLicense, LicenseScopeItem, LicenseConsumption, LicenseSeat, ProgramEnrollment, ReportExport |
| Credentials and portfolio | CertificateTemplate, Credential, PortfolioProfile, PortfolioLink, PortfolioFeaturedItem |
| Community | DiscussionThread, DiscussionPost |
| Platform | MediaAsset, VideoAsset, WebhookEvent, Notification, AuditLog, AuditLogChange, FeatureFlag, PlatformSettings, ProjectTierSetting |

## Identity, organizations and roles

There are two role systems, and only two:

- **Platform role**: `User.role` is the enum `PlatformRole` (`USER`, `SUPPORT`, `ADMIN`). Better
  Auth's admin plugin reads and writes it.
- **Organization role**: `Membership.role` is the enum `MemberRole` (`OWNER`, `ADMIN`,
  `INSTRUCTOR`, `MEMBER`), one role per membership, with a `status` (`ACTIVE`, `SUSPENDED`,
  `REMOVED`). What each role may do is a permission matrix in `src/lib/auth`, not a rank order.

`Organization` is the tenant: a creator studio, an enterprise or a university (`type`), with an
approval lifecycle (`status`: `APPLIED`, `IN_REVIEW`, `APPROVED`, `SUSPENDED`, `CLOSED`), branding
and GST details. It replaces both Better Auth's `organization` table and the old `Tenant`. Better
Auth's organization plugin is not installed, so there is no vendor endpoint that can create
members or organizations: every write goes through the application's own actions.

`Invitation` stores only `tokenHash` (SHA-256 of the emailed token), a `kind`, a `role` and a
`status`. At most one `PENDING` invitation exists per organization and lower-cased email.

The platform itself is not an organization. It appears in the ledger as the `PLATFORM` owner.

## Tenant scoping in the database

Every tenant-owned child carries `organizationId` and references its parent through the pair.
For example, `Lesson` references `Course` through `(organizationId, courseId)`, and its section
through `(courseId, sectionId)`, so a lesson can belong only to a section of its own course,
which belongs to its own organization. Quiz, QuizQuestion, Assignment, LessonResource, Cohort,
Milestone, ProjectInstance, Enrollment, ProgramItem, ProgramCohort, ProgramEnrollment,
LicenseScopeItem, LicenseSeat and LicenseConsumption follow the same pattern.

Two links deliberately cross tenants and are plain foreign keys: a program may include courses and
projects from any organization (`ProgramItem.courseId`, `ProgramItem.projectId`), and a credit-pool
licence may be spent on any organization's catalog (`LicenseConsumption.courseId`, `projectId`).

The database stops a cross-tenant reference; it does not decide who may act. Every action must
still prove the caller's scope in its `where` (see
[Tenancy and authorisation](03-tenancy-and-authorisation.md)).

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
| `PLATFORM` | `GATEWAY_CLEARING`, `PLATFORM_REVENUE`, `TAX_PAYABLE`, `REFUNDS_PAYABLE` |
| `ORGANIZATION`, `MENTOR` | `EARNINGS_PAYABLE` |
| `USER` | `CREDIT` |

There is no cached balance column. A balance is the sum of an account's entries, and the payout
guard reads that sum under a row lock on the account. How each event posts is in
[Commerce and ledger](04-commerce-and-ledger.md).

## Invariants and what enforces them

Unique and partial-unique indexes on plain columns are declared in `prisma/schema.prisma` (Prisma's
`partialIndexes` preview). Everything else is in the "Hand-written invariants" section of
`prisma/migrations/0_init/migration.sql`, and `tests/integration/schema.test.ts` asserts it.

| Invariant | Enforced by |
|---|---|
| One enrollment per user, course and cohort, with a NULL cohort counted as a value | Unique index `enrollments_user_id_course_id_cohort_id_key` with `NULLS NOT DISTINCT` (SQL) |
| One credential per course (per user), per project run, per program enrollment | Partial uniques `credentials_one_per_*_key` (schema) |
| One active primary mentor per project run | Partial unique `mentor_assignments_one_active_primary_key` (schema) |
| One terminal PASS or FAIL verdict per run for final review and for defense | Partial unique `project_reviews_one_terminal_verdict_key` (schema) |
| One live refund per order item | Partial unique `refunds_open_per_order_item_key` (schema) |
| One payment row per provider order and per provider payment | Uniques on `(provider, providerOrderRef)` and `(provider, providerPaymentRef)` (schema) |
| One tax invoice per payment, one credit note per refund | Partial uniques `invoices_tax_per_payment_key`, `invoices_credit_per_refund_key` (schema) |
| One active cart per signed-in user | Partial unique `carts_one_active_per_user_key` (schema) |
| One live (trialing, active, past-due or paused) subscription per user | Partial unique `subscriptions_one_live_per_user_key` (schema) |
| One active price per target, currency, region, interval and mentor level, NULLs counted as values | `prices_one_active_key` (schema, recreated `NULLS NOT DISTINCT` in SQL) |
| Emails and coupon codes are unique case-insensitively | `users_email_ci_key`, `coupons_code_ci_key` (SQL) |
| One pending invitation per organization and email | `invitations_pending_per_org_email_key` (SQL) |
| One unclaimed seat invite per licence and email | `license_seats_invited_email_key` (SQL) |
| One ledger account per owner, kind and currency | `ledger_accounts_*_key` (SQL) |
| The target FK matches the item type on prices, cart items, order items, program items, licence consumptions and coupon scope items | `*_target_matches_*` CHECKs (SQL) |
| A credential's source matches its kind | `credentials_source_matches_kind` (SQL) |
| Exactly one parent or owner: submission files, payments, subscriptions, featured portfolio items | `*_exactly_one_*` CHECKs (SQL) |
| An enrollment or project run granted by a purchase, subscription, licence or program carries that reference | `enrollments_source_has_reference`, `project_instances_source_has_reference` (SQL) |
| A ledger account's owner matches its kind | `ledger_accounts_owner_matches_kind` (SQL) |
| Money amounts are non-negative (refunds, ledger entries, payouts and licence draws strictly positive); basis points are 0 to 10000; cart quantities are positive; currency codes are three upper-case letters | `*_amounts_nonnegative`, `*_amount_positive`, `*_bps_range`, `cart_items_quantity_positive`, `*_currency_format` CHECKs (SQL) |
| A ledger transaction balances, has two or more entries and stays in one currency | Deferred constraint triggers `ledger_txn_balanced`, `ledger_entry_balanced` (SQL) |
| Ledger and audit rows are append-only; entries are written only in the database transaction that inserted their ledger transaction | Triggers `ledger_*_immutable`, `audit_logs_immutable`, `audit_log_changes_immutable`, `ledger_entries_open_transaction_only` (SQL) |
| A ledger account never changes owner, kind or currency and is never deleted | Trigger `ledger_accounts_identity_immutable` (SQL) |
| A lesson belongs to a section of its own course, in its own organization | Composite foreign keys (schema) |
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
| XpEvent, UserStreak, Badge, UserBadge | Read but never written; gamification is P2 | [Issue #102](https://github.com/Practitionist/elluminar_web/issues/102) (gamification, P2) |
| DeviceToken, NotificationPreference | No native app; preferences unused | Notification preferences return with the consent work |
| AiWallet, AiCreditPack, AiUsageEvent, AiConversation, AiMessage | Horizon 2 hypothesis | Horizon 2 |
| SandboxSession, UserProviderIdentity | Written only by the parked Fermion integration ([decision 0011](../decisions/0011-fermion-parked.md)) | If Fermion is resumed |
| DefenseSession | Defense was modelled three ways; it is now `ProjectReview(kind = DEFENSE)` plus `LiveSession(purpose = DEFENSE)` | Not needed |
| IntegrityFlag, ProctorRecord, PeerReviewTask, LiveAttendance | Horizon 3 hypotheses | Horizon 3 |
| TalentBookmark, MentorEndorsement | Horizon 4 hypotheses | Horizon 4 |
| ReferralCode, Referral | Never used | Growth work, if taken |
| IdempotencyKey | Misleading: idempotency is the ledger key and provider keys | Not needed |
| Team, TeamMember, OrganizationRole, Member, Better Auth `organization` and `invitation`, Tenant | Better Auth's organization plugin is removed; Organization, Membership and Invitation replace them | Replaced |
| SsoProvider | The half-built SSO registration is removed | [Issue #97](https://github.com/Practitionist/elluminar_web/issues/97) (enterprise SSO, OIDC) |
| PayoutAccount (was `Tenant.payoutDetails` JSON), MentorAvailabilityWindow (was `MentorProfile.availability` JSON) | No writer yet; a table is added in the pull request that first writes it | First-payout KYC work; mentor onboarding |
| PlatformConfig | Untyped key-value JSON | Replaced by `PlatformSettings` and `ProjectTierSetting` |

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
