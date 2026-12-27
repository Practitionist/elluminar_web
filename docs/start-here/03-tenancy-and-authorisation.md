---
title: Tenancy and authorisation
type: explanation
status: live
last-reviewed: 2026-12-27
---

# Tenancy and authorisation

**Status:** describes the code after the schema rewrite ([ADR 0014](../decisions/0014-single-file-schema-rewrite.md),
[ADR 0015](../decisions/0015-organization-and-typed-membership.md)). It replaces the earlier
description of a better-auth organisation paired with a `Tenant` row. Decisions:
[ADR 0004](../decisions/0004-tenant-isolation.md), [ADR 0005](../decisions/0005-authorisation-policy.md),
both amended by ADR 0015, and [ADR 0028](../decisions/0028-buy-and-sell-sides.md) for selling and buying.

## Model

- A **tenant** is one `Organization` row (`prisma/schema.prisma`). There is no second table
  behind it and no vendor organisation table. It has a **selling side** (`sellStatus`), which uses
  `/studio/[tenantSlug]`, and a **buying side** (`buyStatus`), which uses `/org/[tenantSlug]`. Each is
  NONE, PENDING, APPROVED or SUSPENDED (`OrgSideStatus`) and is approved by staff on its own. For now
  an organisation has exactly one. Its `status` (`OrgStatus`: APPLIED, IN_REVIEW, APPROVED,
  SUSPENDED, CLOSED) is the account as a whole: a side works only while both are APPROVED. Its `type`
  (`OrgType`: STUDIO, COMPANY, COLLEGE) is a label for wording, and chooses the side when someone
  applies (`sidesFor`). An approved one has a public page, `/c/[tenantSlug]`. The same row carries the
  branding, the GSTIN, a per-organisation `commissionBps` override and the approval record. The
  platform has one such row too (`isPlatform`), which sells; its money is booked to the `PLATFORM` owner in the
  ledger ([Commerce and ledger](04-commerce-and-ledger.md)).
- A **member** is a `Membership` row: one user, one organisation, one `role`
  (`OrganizationRole` enum: ORG_OWNER, ORG_ADMIN, ORG_INSTRUCTOR, ORG_STUDENT) and a `status`
  (`MemberStatus`: ACTIVE, SUSPENDED, REMOVED). `(organizationId, userId)` is unique, so a
  person holds exactly one role per organisation. A role is one enum value, not a
  comma-separated string, so a typo cannot be stored.
- A **platform role** is `User.role` (`PlatformRole` enum: USER, STAFF, ADMIN), read by
  better-auth's admin plugin, whose own endpoints are switched off ([Security](06-security.md)). Only ADMIN is checked anywhere. `isPlatformAdmin` in
  `src/lib/auth/roles.ts` is the one predicate to use. STAFF exists in the enum and grants
  nothing yet. `getSession` gives a staff role only to a session that has passed two-factor
  ([Security](06-security.md), "Two-factor for platform staff").
- A **mentor** is a user with a `MentorProfile`; access to a project run comes from a
  `MentorAssignment`, not from membership.
- A **learner** needs no membership. Access to a course is an `Enrollment`, resolved by
  `resolveCourseAccess` in `src/lib/commerce/entitlements.ts`.

Isolation is **logical**: one database, one schema, tenant scoping in application queries,
backed by composite foreign keys (below). There is no per-tenant row-level security. Row-level
security with no policies is enabled on every table only to close Supabase's Data API
([Security](06-security.md)).

## The permission table

`RIGHTS` in `src/lib/auth/permissions.ts` says what each role may do, and nothing else does
([ADR 0029](../decisions/0029-permission-table.md)). A right has a name, the side it works for (`sell`,
`buy` or `whole`), its roles, and whether staff must have approved that side first. In short:

| Role | May |
|---|---|
| ORG_OWNER | Everything. Only an owner manages the team, invites an admin and changes billing details |
| ORG_ADMIN | The rest: content, prices, coupons, earnings, instructors and answers to reviews of a studio; contracts, people, programmes, reports and invoices of a buyer |
| ORG_INSTRUCTOR | Content, prices, live classes, students' questions and grading |
| ORG_STUDENT | Nothing here. The learners of a company or college are members too, and must never grade a peer |

Name a right, never a list of roles: `tenantActionClient(right)` for an action, `requireStudioTenant(slug, right)`
or `requireOrgTenant(slug, right)` for a page, `roleMay(role, right)` for a menu entry or part of a page, and
`rolesWith(right)` in a query. `tests/unit/permissions.test.ts` pins the table for every role, and fails when an
organisation's action or page names no right or when a right is unused.

## Where checks run

| Layer | File | What it checks |
|---|---|---|
| Proxy | `src/proxy.ts` | Only that a session cookie exists on protected prefixes |
| Decision | `resolveTenantAccess` in `src/lib/auth/session.ts` | Membership, side, status, right. Returns a decision; has no side effect |
| Pure predicates | `src/lib/auth/tenant-access.ts` | `canSell`, `canBuy`, `isSeller`, `isBuyer` and the same four for queries (`APPROVED_SELLER`, `APPROVED_BUYER`, `SELLER`, `BUYER`); `tenantDenial`, `tenantHomePath`. The only place that knows what selling and buying mean |
| Layouts and pages | `src/lib/auth/session.ts` | `requireUser`, `requirePlatformAdmin`, `requireStudioTenant`, `requireOrgTenant`: turn a denial into a redirect |
| Server actions | `src/lib/safe-action.ts` | `authActionClient`, `adminActionClient`, `tenantActionClient(right)`: turn a denial into an error |
| Rate limits | `rateLimit(policy)` in `src/lib/safe-action.ts`, `src/lib/rate-limit.ts` | Per-action sliding window, keyed by user or client IP ([Security](06-security.md)) |

Pages and actions share one decision function, `resolveTenantAccess`, so they cannot drift. It
checks in this order, and the order matters:

1. Unknown slug: denied as `not-found`.
2. Not an ACTIVE member and not a platform admin: also `not-found`. A non-member must learn
   nothing about the tenant, so this is checked before side or status.
3. The tenant does not have the side this surface works for (`wrong-surface`). A college's owner cannot open the
   creator studio just because the membership and role would otherwise pass.
4. Status of the side and the account (`inactive` or `not-approved`, below).
5. The role does not have the right (`role`).

Pages turn a denial into a redirect to the tenant's own home (`tenantHomePath`); actions throw
an `ActionError` with a message from `TENANT_DENIAL_MESSAGE` in `src/lib/safe-action.ts`.
`tenantActionClient` takes the side and the need for approval from the right.
Platform admins pass every membership, surface and status check.

## The 18+ gate

Every account must have `User.adultConfirmedAt` before it can use a signed-in surface.

- Email sign-up sends the answer and the acceptance; `src/lib/auth/index.ts` refuses the request
  without both, before anything is stored. The page sends them again with the emailed code, and
  only once the address is confirmed are they recorded, through `src/lib/consent`.
- Someone who types the code later, after signing in instead of on the sign-up page, has not sent
  the answers again, so the gate below asks.
- Every other account without a record (Google sign-up, older accounts) is sent to `/confirm-age`, which returns the person to the page
  they asked for (`src/lib/consent/gate.ts`; the proxy passes the path along).
- `requireUser` (and so every page guard) redirects; `actionClient` (and so every action client)
  refuses. Only `unconfirmedActionClient`, used by the gate's own action, lets such a session act.
  A page that reads `getSession` directly is not gated: use `requireUser` for anything signed-in.
- A roster import needs the admin's confirmation that everyone listed is 18 or older, and a seat
  transfer the same for its new holder. Both are audited.

## Creating organisations and inviting people

Every organisation, membership and invitation write goes through our own code. Better-auth's
organisation and SSO plugins are removed (ADR 0015), so there is no vendor endpoint under
`/api/auth/*` that can create an organisation or add a member. SSO is planned again on typed
organisations (old#97); nothing of it exists today.

**Creating an organisation** is `createOrganizationWithOwner` in `src/lib/auth/organizations.ts`.
It inserts the `Organization`, the creator's ORG_OWNER `Membership` and the audit row in one
transaction, so an organisation never exists without an owner. Non-staff users may own at most
`OWNED_ORGANIZATION_LIMIT` (3) organisations; a taken slug is caught as a unique violation
(`slug-taken`). It has two callers:

- `applyAsOrganization` in `src/actions/enterprise-tenant.ts`: self-service, rate-limited, status APPLIED.
- `adminCreateEnterpriseTenant` in `src/actions/enterprise-tenant.ts`: the sales-led path. A
  platform admin creates an APPROVED COMPANY or COLLEGE organisation (recording
  `approvedById` and `approvedAt`) and invites the customer's first admin as ORG_OWNER.

`reviewTenant` in `src/actions/tenant.ts` is the approval step: platform admins only, and a
compare-and-swap on the status the admin saw, so two reviews cannot both apply.

**Where an application stands** is on `/onboarding` for studios, companies, colleges and mentors, with what
happens next (`src/lib/applications.ts`). Belonging to a college or another organisation stops nobody from
applying. The guards send the owner of an organisation that is refused or switched off there
(`requireTenantMember`); its other members go to their dashboard. The answer goes out as a notice and an email
(`src/lib/application-answers.ts`). A refused mentor (`REFUSED`, always with `MentorProfile.decisionReason`) reads why in both and there, and staff can
look at the application again. Whoever mentors already gets a notice alone when they are paused, suspended or let in again.
A paused one keeps every project they have (`WORKING_MENTOR_STATUSES`) and is offered for no new one.

**Invitations** are `Invitation` rows. `createOrgInvitation` generates a random 32-byte token and
stores only its SHA-256 (`tokenHash`, unique); the plain token exists only in the emailed link
(`/accept-invitation/<token>`), so a database read cannot be turned into a membership. Rules it
enforces: the email is lower-cased, an ACTIVE member cannot be invited again, a lapsed PENDING
invitation (`invitationTtlMs`: 14 days for an ORG_STUDENT, 72 hours for a role with powers) is first moved to EXPIRED, and a second PENDING
invitation for the same organisation and email is refused. The last rule is also held by the
partial unique index `invitations_pending_per_org_email_key` in
`prisma/migrations/0_init/migration.sql`.

**After signing in.** Every way of signing in leads to `/invitations?next=…` (`afterSignInPath` in
`src/lib/auth/safe-redirect.ts`). It lists the open invitations to the account's confirmed address, which
can be put off; without any it goes straight on to `next`. The dashboard keeps showing them. Someone who
opened an invitation's own link goes back to that one instead. `/invitations/[id]` checks that the invitation is
theirs and makes a signed link, so reading it here needs the session and not the email. An account that still
has an address its owner no longer reads therefore sees what is sent there. An invitation that waits for an
address the account gave up is not listed. `next` is only ever a path of our own site (`safeNextPath`), and is kept
through sign-up, the emailed code, two-factor, a password reset and the 18+ question.

`acceptOrgInvitation` finds the invitation through `openInvitation` and then, in one transaction, claims it
with `updateMany({ id, status: PENDING, expiresAt > now })` and requires one row changed, so two
tabs cannot both accept. The signed-in user's email must equal the invited address
(`wrong-recipient` otherwise; for a changed address see below). It then creates the `Membership` with the invited role, or
restores a REMOVED one; if the person is already an ACTIVE or SUSPENDED member the whole
transaction rolls back, claim included (`already-member`). `declineOrgInvitation` turns one down; the
roster and the list of people then say so, and the seat stays reserved until an admin revokes it. Accepting, declining
or ending a seat also closes the person's other open learner invitations there (`closeInvitationsOf`).
An import or a transfer never writes again to an address that declined, and
answers why (`addressesNotToInvite`). Stopping the reminders is no refusal: anyone who holds the email can do it. Only an owner can send a declined one again, one at a time.

Callers: `inviteMember` and `acceptInvitation` in `src/actions/tenant.ts` (studio invitations
are offered only to ORG_ADMIN and ORG_INSTRUCTOR, and only an owner invites an ORG_ADMIN; nobody invites an ORG_OWNER through the form, and an
ORG_STUDENT comes in through a roster. Studios have older ORG_STUDENT rows from before; they stay valid),
`adminCreateEnterpriseTenant` (ORG_OWNER), and the roster actions in `src/actions/roster.ts` (ORG_STUDENT).

**Limits.** Inviting and importing need an APPROVED organisation. They are rate limited per user
and per organisation, and an organisation (and an inviter) may send at most `INVITATIONS_PER_DAY`
invitations in 24 hours, resends included. That cap is counted from the invitation rows and the
audit rows of resends, so it holds without Redis.
A roster import needs an ACTIVE licence, takes `ROSTER_MAX_ROWS` rows, never exceeds the licence's
seats, and sends its mail after the response in small batches
(`src/lib/enterprise/invitation-mail.ts`).

**Managing the team** is owner-only: `src/actions/members.ts` removes a member, changes a role, and
cancels or resends an invitation, also a declined one, for studio and org alike. Every change that could remove an ORG_OWNER
takes the organisation's row lock and is refused when no other active ORG_OWNER is left. Removing a
member also revokes their licence seats and cancels the pending invitations they sent in that
organisation and the learner invitations to them, under every address it knew them by. A seat reserved by a cancelled invitation stays reserved: revoke it and import the
address again to send a new one. Resending replaces the token, so the old link stops working.

## Seats need consent

Typing somebody's address reserves a seat (`INVITED`); it never activates an account or creates a
membership. The answer and the roster are the same whether or not the address has an account, and
show nothing but the address until the person accepts.

A seat becomes `ACTIVATED` in `activateSeatsForUser` (`src/lib/enterprise/roster.ts`) when all of
these hold: the user's email is verified and matches, they are an ACTIVE member of the organisation
(which takes accepting its invitation), the organisation is APPROVED, and the licence is ACTIVE and
in its window. Whichever comes last triggers it: acceptance, the licence payment or activation, a
sign-in, or opening `/learn`. It is safe to call at any time.

**What the organisation can see** is on the acceptance page of a college or company, before the
button. The words are in `src/lib/consent/organization-notice.ts` and describe the pages under
`src/app/(org)` and the files of `src/lib/enterprise/reports.ts`: change them together, and the privacy
page too. Those read people, projects, activity and course progress only through
`src/lib/enterprise/organization-view.ts`: a project is not started, in progress, passed or not completed, activity is a
week, a month or none, and progress made after the organisation's own access ended is left out. A learner who
left keeps the name and email of that day (`Membership.leftName`, `leftEmail`, written by `recordDepartures`)
until they come back. The page sends back which text it showed; an acceptance with another text is refused, and
the record (`ORGANIZATION_ACCESS`, one per organisation) commits with the membership. When the text
changes, members see a request to read it on their dashboard and at `/account/organisations`. Nothing
is blocked.

**When a person changes their address** (`confirmEmailChange`), what waits for the old one keeps showing
the address the organisation typed, and notes the account: `Invitation.movedToUserId` and
`LicenseSeat.userId`. An invitation that gives a role with powers does not follow. This happens only if the account had confirmed the old address, and after the
new one is proven with its code. It gives nothing by itself: accepting still takes the link, which for
the old address is only ever mailed there. So a former holder of a college address cannot take an
invitation meant for the person who has it now, and that person can still accept it.

An import of the old or the new address finds the live seat and answers "already seated". If the seat is
still waiting and the new address was typed, that address gets an invitation too, for the same seat. The
roster keeps the typed address, and once accepted shows the person with "invited as" the old one.

Addresses are stored in lower case and compared exactly. Never use Prisma's `mode: "insensitive"` with
`equals` for one: it is an ILIKE, in which `_` matches any character.

A membership that ended (`REMOVED`) is not consent. A person whose seat was revoked must accept a
new invitation. `tests/integration/org-access.test.ts` and
`tests/integration/organization-notice.test.ts` hold these cases.

## The ownership rule

Every id that arrives from a caller is proven to belong to the caller's scope **in the same
statement that uses it**.

```ts
// wrong: parent checked, child written by bare id
await assertCourseInTenant(courseId, tenant.id);
await db.courseSection.delete({ where: { id: sectionId } });

// right: the predicate travels with the write, and the row count is checked
const { count } = await db.courseSection.deleteMany({
  where: { id: sectionId, courseId, organizationId: tenant.id },
});
if (count !== 1) throw new ActionError("Not found.");
```

Missing and not-yours return the same message so the error cannot be used to probe ids.

Three things enforce the rule:

- An ESLint rule (`eslint.config.mjs`) fails any `update`, `delete` or `upsert` in
  `src/actions/**` whose `where` is only a caller-supplied id.
- `tests/unit/actions-are-actions.test.ts` enumerates every export of every file in
  `src/actions/` and fails if one is not an action built with the clients in
  `src/lib/safe-action.ts`.
- `tests/integration/tenancy.test.ts` calls the course-authoring actions with another tenant's
  ids and expects a refusal with nothing changed ([Testing](07-testing.md)).

## The database backs the rule for parent and child links

Tenant-owned rows carry `organizationId`, and a child reaches its parent through the pair
`(organizationId, parentId)`. The parent declares `@@unique([organizationId, id])` and the child
declares a relation over both columns, for example `Lesson` to `Course` and `QuizQuestion` to
`Quiz` in `prisma/schema.prisma`. Postgres therefore rejects a child whose parent belongs to
another organisation, even if an action forgot its `where`. Two links are deliberately plain
foreign keys because they cross tenants by design: a programme that includes another
organisation's course, and a credit-pool licence spent on another organisation's catalogue.

This is a backstop, not the decision. The key stops a cross-tenant reference; it does not say who
may act. The ownership predicate in every statement stays mandatory. The earlier rejection of
adding `organizationId` to every child table (ADR 0004) was written for a frozen schema and no
longer applies. `tests/integration/schema.test.ts` and `schema-rules.test.ts` hold the cases, for example that a
course section cannot point at another organisation's course.

We still reject per-request row-level security with a tenant setting: it means wrapping every
Prisma query in a transaction, which conflicts with the existing transactions and the
transaction-mode pooler.

## One policy, used everywhere

- **Approval is a capability requirement**, not a blanket gate (`tenantDenial`
  in `src/lib/auth/tenant-access.ts`). An organisation whose side is PENDING may draft (the layouts
  show it a banner on purpose). A suspended side is blocked, and a SUSPENDED or CLOSED account is
  blocked from everything. Staff approve or suspend a side (`reviewTenant` in `src/actions/tenant.ts`),
  and the account follows: open while a side is approved, suspended when none is left.
  A right that needs the platform's approval says so in the table (`approval`): minting coupons
  (`createTenantCoupon` in `src/actions/ops.ts`), and in the org portal every licence, roster,
  programme and invitation action. A licence of an unapproved organisation cannot be activated,
  not even by staff. Only APPROVED organisations have a public page, and only approved sellers appear in the catalogue
  (`src/lib/catalog-visibility.ts`). Buying is gated separately: only
  published, non-private items from approved sellers can be sold
  (`src/lib/commerce/pricing.ts`). Platform admins are never blocked, so they can open a
  suspended organisation.
- **There is no preview bypass.** Authorisation is the same in every environment. Dashboards are
  reviewed with seeded accounts, one per role.
- **Every page calls its own guard.** Admin pages call `requirePlatformAdmin()`; studio and org
  pages name the right they need.
- **`isPlatformAdmin` is the only admin predicate**, including in `adminActionClient`.
- **Administrative changes are audited in the same transaction**, through `writeAudit` in
  `src/lib/audit.ts`, which accepts only a transaction client.
- **A licensed programme's items are frozen** (`src/lib/enterprise/program-freeze.ts`): they can't
  change while a licence for it is ACTIVE or is a draft that has taken money, or an organisation
  could pay for one course and add the rest of the marketplace. Platform staff can, with an audit row.

## What staff approve, see afterwards and take down

| What the studio does | Before it is online | Afterwards |
|---|---|---|
| Sends a course | Staff read every lesson on `/admin/moderation/courses/[courseId]` and approve exactly what they read, or send it back with a reason (`reviewCourse`) | |
| Changes a lesson, a title, the words on the page, a name or the picture of something published | Nothing: it is online at once | One row on the staff list per item until staff mark it as seen or take the item off sale |
| Changes the organisation's name, or the partner on its certificates | Nothing | One row for the organisation |
| Changes a project's brief, steps, marking guide or number of reviews | The next version waits for staff ([ADR 0027](../decisions/0027-project-versions.md)) | |

- **The list is `ContentChange`**: what kind of change, first and last time, who. It holds no copy of the content. `noteChange` in
  `src/lib/moderation.ts` writes it in the transaction of the change, under the item's row lock. Marking a row as seen
  names the moment of the last change, so a newer one stays on the list. A course that waits for approval has a row too, and an
  approval that does not name it is refused. The page keeps the revision that a review started with in its address (`since`),
  also when staff open another lesson. After a change it says what is new, and only "I have looked again" or starting over
  takes the newer revision.
- **Taking off sale** is `takeOffline` in `src/actions/moderation.ts`, for staff only and with a reason. The item becomes a
  draft: it leaves every list at once, carts refuse it, and money for a checkout that was open is held for a refund. People
  who have it keep it, also when their subscription or licence is renewed. Only a new approval puts it back.
- **The reason is `ContentDecision`.** The studio reads it on the item's page and in a notice to its owner, its admins and whoever made the item.
  The audit row says what happened without the reason, because it can never be erased. An approval is told to the same people:
  the item, or its new version, is on sale.
- **What staff decide about an organisation is `OrganizationDecision`** (`src/lib/application-answers.ts`): approved, refused or
  switched off, the last two with a reason. Its owners get a notice and an email, and read the reason on `/onboarding`.
- **A course that is not published opens as a preview** at its public address, for the studio's teaching roles and staff
  (`canPreviewItem`). Of its lessons, only the free previews open there; the others are read in the studio's editor and on
  the staff page.
- **A free preview lesson opens for anyone**, without an account, from the page of a public course on sale. The page
  (`courses/[tenantSlug]/[courseSlug]/lessons/[lessonId]`) loads that one lesson and nothing else of the course. A quiz, an
  assignment and a code lab can't be opened this way. Files and videos are limited for each visitor (`lesson-preview`), and new
  addresses for a playing video too (`video-playback`).
- **Staff open any course discussion** and can remove a question or one reply (`removeDiscussion`). The text stays in the
  database, nobody can open it, and its author is told why.

`tests/integration/take-down.test.ts` holds these rules.

## Who is named on a course or project

An ORG_OWNER or ORG_ADMIN of the studio chooses the instructors of a course (`setCourseInstructors`) and the author of a project
(`setProjectAuthor`), among active members with a teaching role (`nameableWhere` in `src/lib/content-names.ts`). An
ORG_INSTRUCTOR sees the names and cannot change them. The change is audited and, like the title and summary, takes effect
on a published page at once, without another staff review. Being named is never read by an access check.

A public page shows a name only while that person agrees to it (`CONTENT_NAME_PUBLIC`, off by default, chosen in
`/account/consent`). Without a yes the page names the studio alone. It shows the name only: no picture, email address or link.
They agree to pages that anyone can open, so a PRIVATE item, or one of a studio that is not approved, names nobody, and the
list of a person's pages in `/account/consent` leaves it out (`isPublicItem`).

| What happened to the person | Instructor of a course | Author of a project |
|---|---|---|
| Took their consent back | Hidden | Hidden |
| Left the studio, or lost the teaching role | Hidden: they no longer teach it | Shown: they still wrote it |
| Membership suspended, account banned or erased | Hidden | Hidden |

Whoever is newly named gets one in-app notice (`notifyNamed`), unless they named themselves: which studio, which course or
project, whether their name is shown, and how to object. A new order or an unchanged save sends nothing.

The record stays in every case, so a name comes back if the reason ends. `tests/integration/content-names.test.ts` holds
these cases.

## Who may review a course or project

People who took it, from a third of a course or the final marking of a project, and nobody close to it. The table of every
way to have an item is in [ADR 0039](../decisions/0039-reviews-from-buyers.md).

- **The proof is never sent.** `saveReview` (`src/actions/reviews.ts`) finds the enrollment or run for the signed-in person and
  the product (`findProof` in `src/lib/reviews/standing.ts`), and the row's foreign keys hold person, product and proof together.
- **`outsiderWhere` is asked twice**, when a review is saved and when reviews are shown: not our staff, never on the studio's
  team, not a mentor of the item. So a review disappears by itself when its writer joins.
- **Other people read reviews only through `src/lib/reviews/public.ts`**, which says what is shown: the short name with consent,
  "Passed" only when ticked and true, a refund when there was one.
- **The studio answers** with the right `reviews.answer`, once, on `/studio/[tenantSlug]/reviews`. **Staff** read what the filter
  held and what was reported on `/admin/reviews`, and take down only for one of the listed reasons.

`tests/integration/reviews.test.ts` holds these rules.

## Gaps closed after pull request old#93 (hardening follow-ups)

Each is held by a case in `tests/integration/state-gaps.test.ts`.

1. `reviewStepSubmission` (`src/actions/project-work.ts`) moved the project run
   unconditionally, so a checkpoint completed after the final verdict pulled a PASSED run
   back into progress. The move is now a compare-and-swap from IN_PROGRESS, IN_REVIEW or
   CHANGES_REQUESTED, and the whole review rolls back otherwise. Rubric scores are checked
   against the criterion's weight, which is also stored as the maximum (the caller's value is
   ignored). The mentor check is part of the review lookup, so a review on someone else's
   run gets the same message as one that does not exist.
2. Learner actions answered "enrolled?" differently from the pages. One rule now serves both,
   `accessGrantingEnrollmentWhere` in `src/lib/learning/enrollment.ts`: an enrolment with at
   least one live access grant ([ADR 0018](../decisions/0018-access-grants.md)). A finished course
   stays usable (rewatch, retake a quiz within its attempt limit, discuss) for as long as a grant
   does; a refunded or expired one does not. `resolveCourseAccess`, `requireActiveEnrollment` and the discussion actions all use it.
3. `submitQuizAttempt` wrote progress against the enrolment recorded when the attempt started.
   It now re-checks that the enrolment still grants access and belongs to the quiz lesson's
   course, and grades an attempt once (compare-and-swap on `submittedAt`). The grading is in
   `src/lib/learning/quiz-attempts.ts`, which also closes attempts that ran out of time.
4. Drip release (`isLessonUnlocked`) was enforced only by the course player. `markLessonProgress`,
   `startQuizAttempt` and the quiz page now enforce it too.
5. `recordLicensePayment` took a payment on a CANCELLED or EXPIRED licence. Its first statement
   is now a compare-and-swap that accepts only DRAFT or ACTIVE and holds the licence's row lock.
   Since then, money for a contract that is over is recorded when staff confirm that it arrived, and changes nothing else ([ADR 0025](../decisions/0025-billing-a-college.md)).
6. `bulkEnrollSeats` accepted any activated seat of the organisation. A seat must now be on an
   ACTIVE PROGRAM licence for the cohort's programme, the same set the cohort panel offers.
7. `acceptAnswer` could accept a removed or flagged post and worked on LOCKED or REMOVED
   threads; the thread page showed a REMOVED thread by direct URL. All three are closed.
8. `submitCourseForReview` could move a PUBLISHED course back to IN_REVIEW; it is now a
   compare-and-swap from DRAFT or ARCHIVED. `upsertQuiz` and `upsertAssignment` attach
   only to a lesson of the matching type.
9. `finalizeProjectRun` read the run status and then wrote it unconditionally, so two
   final verdicts submitted together both applied. The final-verdict action in
   `src/actions/project-work.ts` now moves the run by compare-and-swap, and the partial
   unique index `project_reviews_one_original_verdict_key` allows one original PASS or FAIL per
   run and review kind.

## Gaps closed on 2026-11-11 (pull request old#93)

Kept so that anyone who finds a remnant of the old behaviour recognises it.

1. Course-authoring actions checked the course and then updated or deleted a section, lesson,
   cohort, quiz, question or assignment by a bare caller-supplied id. Because any signed-in user
   can create a STUDIO organisation (`applyAsOrganization`), this was reachable by anyone with an
   account.
2. Organisation status was not enforced: a suspended tenant kept full access.
3. Deploy previews and the `dev` branch deploy let any signed-in user past role and membership
   checks, against the shared database.
4. Admin pages relied on the layout guard alone, and several studio pages passed no role list.
5. Other unbound ids: quiz attempts on lessons outside the enrolled course, accepted answers
   from another thread, step and review ids not tied to the project, certificate templates
   and catalogue scopes naming another tenant's rows, tenant coupons applied to other tenants'
   items, programme unlock rules on another programme's items.

## Sign-in and consent in brief

- **Ways in.** Email and password (10 characters or more for a new one), or Google where it is
  configured. A new email address is confirmed with a typed code. Staff also need two-factor.
- **18+ and the legal pages.** Asked at sign-up, or once at `/confirm-age`. Guards and action
  clients refuse an account that has not answered.
- **Consent records.** Each answer is a new row against the exact words shown; none is edited.
  Withdrawing adds a row. Marketing email has a purpose in the schema, but nothing asks for it or
  sends it today.
- **What a person can do themselves** is under `/account`: name and phone number, password, email
  address, signed-in devices, and what they agreed to
  ([Security](06-security.md), "The account page").

## Session behaviour worth knowing

Describes `src/lib/auth/index.ts` today.

- Sessions and verification values (email codes, password reset) are stored in Postgres
  and nowhere else. There is no cookie cache and no `secondaryStorage`, so a role change, a block
  or a revoked session applies on the next request. The cost is two indexed lookups, session
  then user, each time a session is read; within one page render the read is shared.
- **A blocked or erased person has no session** (`withoutClosedAccounts` in `src/lib/auth/closed-account.ts`). It stands in
  front of the one query with which better-auth finds a session, so it holds for pages, actions, routes and better-auth's
  own endpoints alike, and costs no further query. A block with an end date (`banExpires`) is over once that has passed.
- An email sign-up is confirmed with a 6-digit code (`src/lib/auth/email-code.ts`), which also signs
  the person in. Both the code and a request for a new one must come with the account's password
  ([Security](06-security.md), "Passwords and new addresses").
- A password reset ends every session of that user (`revokeSessionsOnPasswordReset`).
- Upstash Redis holds only the rate-limit counters (`src/lib/auth/rate-limit-storage.ts`), so an
  outage there cannot stop a sign-in or log anyone out.
- A name typed at sign-up or in the account is checked on the server (`src/lib/names.ts`); a name
  from a Google profile is cleaned instead of refused.
- The configured plugins are `admin` (default role USER, admin role ADMIN), `twoFactor`,
  `emailOTP` (over HTTP only its check of a new address is switched on) and `nextCookies`. There is no organisation or SSO plugin; `src/lib/auth/client.ts` mirrors this.
- Every sign-in runs `activateSeatsForUser` (see "Seats need consent"); a failure there is logged
  and never blocks sign-in.
- `DEV_DISABLE_AUTH=true` impersonates a seeded admin (`getSession` in `src/lib/auth/session.ts`).
  It is ignored when `NODE_ENV` is `production`.
