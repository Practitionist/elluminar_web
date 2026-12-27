---
title: Product direction
type: explanation
status: live
last-reviewed: 2026-12-27
---

# Product direction

**Status:** direction of record as confirmed by the founder on 2026-11-11. It adopts the
"dual engine" strategy drafted in October 2026 and supersedes the B2B-only rule of issue old#83.
Prices, revenue splits, unit economics, competitor analysis and named leads are in the
Notion (Elluminar / Business Model & Pricing, Strategy & Competition, Growth & Sales).

Both courses and mentor-reviewed projects are being built. Horizon 1 comes first; the later
horizons are hypotheses.

## What Elluminar is

A learning platform where the outcome is **work that has been reviewed**, not a video watched.
It combines three things:

1. **Courses** by practitioners, run live as cohorts and then kept as self-paced versions.
2. **Role tracks**: ordered sets of courses and projects aimed at a job.
3. **Mentor-guided projects** in three sizes (Sprint, Capstone, Flagship), graded against a
   rubric by a vetted mentor, ending in a verifiable credential and a public portfolio.

The parent company runs two products. **Familiarise** sells live one-to-one time: consultations,
trials, retainers, webinars, classes. **Elluminar** sells graded learning: courses, workshops,
projects, fellowships, credentials. The rules that keep them apart:

- Stand-alone one-to-one calls belong to Familiarise. In Elluminar, mentors meet learners only
  inside a course or project.
- If learners must submit graded work to earn a credential, it is an Elluminar course or
  workshop. If the value is the live room, it is a Familiarise class.
- Familiarise issues attendance receipts. Only Elluminar issues skill credentials.
- Consequently Elluminar does not build mentor booking or webinars (issue old#19 is closed by
  this boundary).

## Roles

One word per role on every screen, email, notice and error message. The database uses the same
words since 27 December 2026, by decision D-27 in Notion (Elluminar / Decision Log). The glossary in
[requirements](02-requirements.md) has the few code names that still differ.

- **Student:** a person who learns.
- **Instructor:** teaches courses.
- **Author:** writes a project, and is paid once for it (outside the product for now).
- **Mentor:** reviews students' project work, and is paid per review.
- **College or Company:** an organisation that buys for its people. Where the kind is not known,
  "organisation".

Author and mentor are two jobs. One person may do both. Nobody reviews their own work as a
student.

Instructors and authors work in the **Studio**. An account that sells content is "your studio".

## Who pays: two engines

**Individuals (B2C).** A ladder with four rungs: free diagnostics and a public portfolio;
single courses and projects bought one at a time; an optional pass; a high-touch fellowship.
Instructors have their own storefronts (`/c/[tenantSlug]`). How we reach learners is kept in
Notion (Elluminar / Growth & Sales).

**Institutions (B2B and B2B2C).** Three loops through the `/org/[tenantSlug]` portal:

- **A. Readiness cohorts and seat licences** for companies and colleges (built: licences,
  rosters, programmes, credit pools).
- **B. Sponsored problem statements**: a company funds a real project brief (not built).
- **C. Verified talent and compliance exports** for universities (not built).

One organisation is one account. Studio, college or company is only what it calls itself; what it may
do is a separate ability to sell and to buy, each approved by staff
([ADR 0028](../decisions/0028-buy-and-sell-sides.md)). Today a studio sells and a college or company
buys. A college or company may sell its own courses later, through the same ability. Having both at
once is refused until teaching and administration are separate roles. There are no studios inside an
organisation, and a programme is a list of courses and projects from its own and from the catalogue.

## Who supplies

- **Instructors** teach courses; **authors** write a project once.
- **Pooled mentors** (and a studio's own assistants) do the reviewing, so an author's time is
  not the limit on how many students a project can serve.
- **How each is paid.** The studio that sells a course or project and the platform share the income of a sale. A mentor
  gets a fixed fee from the platform for each completed review, pass or fail, and no part of the sale
  ([ADR 0019](../decisions/0019-mentor-fee-per-review.md)). An author is paid once, outside the product for now. The
  values are kept in Notion (Elluminar / Business Model & Pricing).

## Horizon 1 (committed): make it safe to take money

Goal: the existing product becomes production-safe and can take real payments.

- Close the trust-boundary and money-path defects (see `docs/start-here/06-security.md`).
- Legal and brand: real entity details in `src/lib/brand.ts`, invented testimonials and
  statistics removed, policies in place (issues old#36, old#37).
- GST-compliant tax invoices for institutional sales (issue old#46).
- Live payments (issue old#38), a separate production database and backups (issues old#35, old#39).

**Exit gate:** every launch blocker closed. The commercial target, supply and demand plan are
kept in Notion (Elluminar / Growth & Sales).

Projects that require a defense (every size except Sprint) can be passed since the live defense
exists ([decision 0040](../decisions/0040-calls-and-defence.md)). Capstone and Flagship stay
listed as "Coming soon" and cannot be bought until the owner puts them on sale.

## Horizons 2 to 4 (hypotheses)

| Horizon | Idea | Depends on |
|---|---|---|
| 2 | Interactive workspaces inside lessons and projects (architecture canvas, in-browser code runners); AI first-pass review of submissions; recorded mentor walkthroughs; the optional pass | Horizon 1 gate; evidence that learners finish graded projects |
| 3 | Live and recorded project defenses with generated questions; a second vertical beyond technology; sponsored problem statements; university compliance exports; automated payouts | Institutions using the product; mentor turnaround under a day |
| 4 | Further verticals; hiring-partner talent search; international payments and pricing; custom domains | Two verticals established |

These are recorded so the architecture does not block them, not because they are scheduled.
Each needs its own decision when its gate is met.

## Explicitly not doing

- School and entrance-exam content.
- Mentor booking and webinars (Familiarise).
- Income-share or success-fee financing (issue old#25).
- Low-priced digital downloads (issue old#26) and scholarship-quiz discounting (issue old#27).
- A native mobile app (issue old#29).
- An open community chat (issue old#61). A project and a cohort each have their own chat with their mentor or
  teachers (issue #47, [ADR 0031](../decisions/0031-chat-with-stream.md)); a course has discussions.
- A free multi-stage acquisition funnel that needs an operations team (issue old#7).

## Dates that constrain the plan

- **About 13 May 2027:** the main obligations of India's Digital Personal Data Protection
  Rules apply (notice, safeguards, breach intimation, erasure, data-principal rights).
- **Before the first invoice:** GST registration status and invoice format confirmed with the
  company's accountant.

## Where decisions are recorded

- Business decisions: Notion (Elluminar / Decision Log).
- Technical decisions: `docs/decisions/`.
- The backlog and its triage: GitHub issues. Issue old#83 remains as history; its B2B-only clause
  is superseded by this page.
