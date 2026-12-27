---
title: Requirements
type: reference
status: partial
last-reviewed: 2026-12-27
---

# Requirements

**Status:** adapted on 2026-11-11 from the October 2026 requirements draft. The "State" column
has two sources. Rows that cite pull request old#93 are covered by its tests; the row that says
"cannot pass today" was confirmed by reading the code. Rows that cite an `old#N` number repeat that
issue's claim and were not re-checked; rows marked "Built" rest on the 2026-11-11 code survey, not on a
test. Horizon 1 rows are commitments; later rows are hypotheses (see
[Product direction](01-product-direction.md)). Prices and split percentages are kept in Notion
(Elluminar / Business Model & Pricing).

## Actors

| Actor | Identified by | Surface |
|---|---|---|
| Learner | Signed-in user | `/learn`, catalogue, cart, public portfolio `/p/[slug]` |
| Studio owner or admin | Member `owner`/`admin` of a STUDIO tenant | `/studio/[tenantSlug]`, storefront `/c/[tenantSlug]` |
| Studio instructor | Member `instructor` of a STUDIO tenant | Studio authoring and grading; no billing or payouts |
| Mentor | User with an ACTIVE `MentorProfile` and an assignment | `/mentor` |
| Organisation admin | Member `owner`/`admin` of a tenant that buys (a company or college today) | `/org/[tenantSlug]` |
| Organisation learner | Member `member` of such a tenant | `/learn/org` |
| Platform admin | `User.role = admin` | `/admin` |

## Glossary

The word people read, and the name the code keeps. Roles are defined in
[product direction](01-product-direction.md#roles).

| On screen | In code and data |
|---|---|
| Student | learner, `Enrollment.userId`, `ProjectRun.userId`, `OrganizationRole.ORG_STUDENT` in a company or college |
| Instructor | `OrganizationRole.ORG_INSTRUCTOR` |
| Author | `Project.author`, a member of the studio; the studio sets it. The project page names the author only with their consent |
| Mentor | `MentorProfile` |
| Studio | An `Organization` that sells (`sellStatus`), of type `STUDIO` today; "creator" in some file and function names |
| College | `OrgType.COLLEGE`; "enterprise" in file and function names covers colleges and companies |
| Company | `OrgType.COMPANY` |
| Project a student is doing | `ProjectRun`; `/mentor/instances/<id>` in the address |
| Step | `ProjectStep`, handed in as a `StepSubmission` |
| Licence, contract | `License`; `ORG_LICENSE` as the source of access |
| Redemption from a credit pool | `PoolRedemption` |
| Cohort or group in a college's programme | `ProgramGroup`. A `Cohort` is a public dated run of a course |
| Organisation | `Organization`, "tenant" |
| Practice (plan) | Plan code `MENTOR` |

## Functional requirements

### Identity and access

| Id | Requirement | Horizon | State |
|---|---|---|---|
| AUTH-01 | Email and password with a code to confirm the address, Google sign-in | 1 | Built |
| AUTH-02 | Organisation single sign-on with verified domains (OIDC first; SAML and SCIM on demand) | 1–2 | Not built: the earlier half was removed with the schema rewrite (old#97) |
| AUTH-03 | Each surface enforces the side it works for (selling or buying), its status and role, on pages and on actions | 1 | Built (pull request old#93) |
| AUTH-04 | Every caller-supplied id is proven to belong to the caller's scope | 1 | Met for the audited actions (pull request old#93); held by a lint rule and tests |
| AUTH-05 | Banning or anonymising a user ends their sessions at once | 1 | Banning: built. Anonymising: not built (#51) |
| AUTH-06 | Platform staff need two-factor for any staff page or action, whatever way they signed in | 1 | Built: authenticator app and backup codes (issue #22). It is not offered to learners, creators or organisation admins |

### Catalogue and authoring

| Id | Requirement | Horizon | State |
|---|---|---|---|
| CAT-01 | Curated catalogue plus self-serve creator storefronts | 1 | Built |
| CAT-02 | One course can run as a live cohort and as self-paced | 1 | Built |
| CAT-03 | Role tracks as ordered programmes | 1–2 | Programmes built; dedicated track pages not |
| CAT-04 | Authoring covers description, thumbnail, rich article lessons, draft preview, safe embeds | 1 | Safe embeds and draft preview built. A course description is saved by the server, but the studio has no field for it. Thumbnail and rich articles not (old#64) |
| CAT-05 | Only published items from approved tenants can be bought | 1 | Met (pull request old#93) |

### Learning and assessment

| Id | Requirement | Horizon | State |
|---|---|---|---|
| LMS-01 | Entitlement is enforced on every course sub-route and action: quiz, assignment, resource, discussion | 1 | Built; the shared rule is `accessGrantingEnrollmentWhere` |
| LMS-02 | A catalogue licence with an empty allow-list grants nothing | 1 | Met (`src/lib/commerce/entitlements.ts`) |
| LMS-03 | Live sessions can use an external meeting link | 1 | Built: Google Meet, Zoom and Teams links, calendar entries, rescheduling and cancelling; joining goes through `/join/<id>`, which checks access, from 15 minutes before until the end. Reminder emails are sent; no attendance, and nothing records classes yet |
| LMS-04 | Quizzes, assignments with file submissions, grading queue, completion gates before a credential | 1 | Built |

### Projects and mentoring

| Id | Requirement | Horizon | State |
|---|---|---|---|
| PRJ-01 | Projects in three sizes, each offered at up to three mentoring levels | 1 (configuration) | Sizes built; levels not |
| PRJ-02 | Admin assigns a studio's assistant or a pooled mentor, with a due date, and replaces one who is lost | 1 | Assignment, replacement, the kickoff call, vacancy reminders, due dates for reviews and a list of late ones built |
| PRJ-03 | A mentor records a defense verdict so Capstone and Flagship projects can be passed | 1 | **Not built: these projects cannot pass today, so they show as "Coming soon" and cannot be bought** |
| PRJ-04 | Passing issues a verifiable credential and updates the public portfolio | 1 | Credential built, with its scores on the public page and one appeal of a FAIL; nothing creates a portfolio yet |
| PRJ-05 | Recorded mentor walkthrough over the learner's work | 2 | Not built |

### Interactive workspaces (hypothesis)

| Id | Requirement | Horizon |
|---|---|---|
| ART-01 | Rich document editor for written deliverables | 1–2 |
| ART-02 | Architecture canvas embedded in lessons and project steps | 2 |
| ART-03 | In-browser code runners; a server runner only for compiled languages | 2 |
| ART-04 | Spreadsheet workspace for finance tracks | 3 |
| ART-05 | Pinned critique over images and video | 4 |

### AI assistance (hypothesis)

| Id | Requirement | Horizon |
|---|---|---|
| AI-01 | Critique of a canvas, code or sheet against the rubric | 2 |
| AI-02 | First-pass check of a step submission and a short brief for the mentor | 2 |
| AI-03 | Defense questions generated from the learner's own work | 3 |
| AI-04 | Metered usage with a cost ceiling per sale | 2 |

### Commerce

| Id | Requirement | Horizon | State |
|---|---|---|---|
| COM-01 | A payment is bound to its order by a verified provider reference and the amount is confirmed | 1 | Met (pull request old#93) |
| COM-02 | Zero-price orders skip the payment provider | 1 | Built: `fulfillFreeOrder`, for free courses and carts a coupon takes to zero |
| COM-03 | A tenant's coupon applies only to that tenant's items | 1 | Met (pull request old#93) |
| COM-04 | Each sale posts ledger entries for the seller and the platform; a mentor is paid per completed review, not from the sale | 1 | Built: seller and platform per sale; the mentor per completed review, paid by the platform ([ADR 0019](../decisions/0019-mentor-fee-per-review.md)) |
| COM-05 | GST-compliant tax invoice for every sale, including manual licence payments and subscriptions | 1 | Partly: a plain invoice without tax is issued and can be downloaded for all three. A college gets a proforma before it pays ([ADR 0025](../decisions/0025-billing-a-college.md)). After GST registration a tax invoice needs the buyer's state, which contracts ask for and checkout does not yet (#24) |
| COM-06 | Refund within the policy window; a failed provider refund restores access and reverses ledger and credit note | 1 | Built: the reversal runs only after the provider confirms, so a refused refund changes nothing |
| COM-07 | The pass unlocks only courses whose creator opted in | 2 | Not built |

### Institutions

| Id | Requirement | Horizon | State |
|---|---|---|---|
| ENT-01 | Programme, credit-pool and catalogue licences; roster import; seat limits; ordered programme cohorts; a seat activates only when its person accepts | 1 | Built |
| ENT-02 | Revoking a seat or cancelling a licence revokes enrolments and project runs | 1 | Built: access and unfinished project runs end; finished runs and credentials stay |
| ENT-03 | Sponsored problem statements | 3 | Not built |
| ENT-04 | University compliance exports | 3 | Not built |

## Non-functional requirements

| Id | Requirement |
|---|---|
| NFR-01 Integrity | Every change to an order, payment, refund, enrolment, project run, licence or payout is a compare-and-swap inside a transaction, verified by row count |
| NFR-02 Idempotency | Every webhook, scheduled job and money operation can run twice with the same result |
| NFR-03 Isolation | No request can read or change another tenant's rows; proven by integration tests |
| NFR-04 Abuse | Server actions that move money, send mail, store files or publish posts are rate limited per caller (old#65); the policies are in `src/lib/rate-limit.ts` |
| NFR-05 Latency | Compute runs in the same region as the database; a payment webhook answers well inside five seconds |
| NFR-06 Retention | Personal data can be anonymised while invoices and ledger entries are kept for the statutory period |
| NFR-07 Environments | Non-production never uses the production database |
| NFR-08 Cost | Code exercises run in the browser where possible; AI cost per sale has a ceiling |
