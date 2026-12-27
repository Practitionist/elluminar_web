/**
 * CI-only: screenshots every page of a running app backed by a throwaway,
 * demo-seeded local database. Run by `.github/workflows/screenshots.yml`; `pr-screenshots.mts` turns its
 * `results.json` into the pull request comment.
 *
 * Signed-in pages use real session rows with a signed better-auth cookie, so
 * each role sees its own view. Staff pages have no shortcut: the admin sets two-factor up through
 * the app's own endpoints. It refuses any database that is not local.
 */
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { chromium, type Browser, type BrowserContext } from "@playwright/test";
import { Client } from "pg";

import { blockWords } from "../../src/lib/auth/block-reasons";
import { summaryContent } from "../../src/lib/email/daily-summary";
import { renderEmail, type EmailContent } from "../../src/lib/email/layout";
import { totpFor } from "./totp";

const BASE = "http://localhost:3000";
const OUT = "screenshots";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const databaseUrl = required("DIRECT_URL");
if (!["localhost", "127.0.0.1"].includes(new URL(databaseUrl).hostname)) {
  throw new Error("Refusing to run against a database that is not local.");
}
const secret = required("BETTER_AUTH_SECRET");
const db = new Client({ connectionString: databaseUrl });

type Row = Record<string, string>;

async function one(label: string, sql: string, params: unknown[] = []) {
  const { rows } = await db.query<Row>(sql, params);
  if (!rows[0]) console.warn(`no data for ${label}`);
  return rows[0] as Row | undefined;
}

const userByEmail = async (email: string) =>
  (await one(email, `select id from users where email = $1`, [email]))?.id;

type Target = {
  area: "marketing" | "learner" | "studio" | "org" | "mentor" | "admin";
  name: string;
  route: string;
  path: string;
  email?: string;
  mobile?: boolean;
  /** Name of a button to press before the shot. */
  click?: string;
  /** Name of a tab to open before the shot. */
  tab?: string;
  /** Runs in the page before its own scripts, to stand for another browser. */
  before?: string;
  /** For a picture of the page that is meant to be missing. */
  notFound?: boolean;
};

type Result = Target & {
  viewport: "desktop" | "mobile";
  file: string;
  status: number | null;
  finalUrl: string;
  outcome: "ok" | "redirected" | "errored";
  h1: string;
  problems: string[];
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
  overflowX: number;
  overflowing: string[];
};

const targets: Target[] = [];
const skipped: string[] = [];

function add(t: Target) {
  targets.push(t);
}

/** Adds a page whose path needs ids from the database; records it as skipped otherwise. */
function addDynamic(row: Row | undefined, t: Omit<Target, "path">, path: (r: Row) => string) {
  if (row) add({ ...t, email: row.email ?? t.email, path: path(row) });
  else skipped.push(`${t.route} (${t.name}): no seeded row`);
}

/** Accounts the demo seed creates (prisma/seed.ts, prisma/seeds/complex-mock.ts). */
const SEEDED = (local: string) => `${local}@seed.elluminar.invalid`;
const ADMIN = SEEDED("admin");
const NEWCOMER = "newcomer@demo.test";
const NEW_STAFF = "new-staff@demo.test";
/** A student of a college who applied with a studio and as a mentor. */
const APPLICANT = "applicant@demo.test";
const INVITE_TOKEN = "screenshot-invitation-token";
const COLLEGE_INVITE_TOKEN = "screenshot-college-invitation-token";

/** The course whose page is photographed. */
const PUBLIC_COURSE = `
  select c.id, o.id as "organizationId", o.slug as tenant, c.slug from products c join organizations o on o.id = c.organization_id
  where c.type = 'COURSE' and c.status = 'PUBLISHED'
  order by (select count(*) from enrollments e where e.course_id = c.id) desc limit 1`;

/** The course that the studio's detail pages show: it has the quiz and the assignment. */
const STUDIO_COURSE = `
  select c.id, c.slug, o.slug as tenant, o.id as "organizationId" from products c join organizations o on o.id = c.organization_id
  where o.slug = 'demo-academy' and c.type = 'COURSE' and c.status = 'PUBLISHED'
  order by (select count(*) from lessons l where l.course_id = c.id and l.type in ('QUIZ','ASSIGNMENT')) desc limit 1`;

const REVIEWER = (n: number) => `reviewer${n}@demo.test`;
/** Invented reviews: the stars, the text, and whether the short name is shown. The last two wait for staff. */
const REVIEWS: Array<[number, string, boolean]> = [
  [5, "Invented review. The exercises build on each other, and I could use the second one at work the same week.", true],
  [2, "Invented review. The first half is fine.\n\nThe second half goes too fast, and two exercises have no solution.", false],
  [4, "Invented review. Clear lessons. I wish there were more examples about testing.", true],
  [1, "Invented review. Not for beginners, although the page says so. I gave up after a third.", false],
  [5, "Invented review. <b>This markup</b> and https://example.com are shown as they were typed.", false],
  [3, "Invented review. Good text, but call me on 90000 00000 if you want my notes.", false],
];

/** Six invented students of the course that the pictures show, each with a review. */
async function prepareReviews() {
  const course = await one("reviewed course", PUBLIC_COURSE);
  if (!course) return;
  for (const [i, [stars, body, showName]] of REVIEWS.entries()) {
    const [userId, enrollmentId, reviewId] = [randomUUID(), randomUUID(), randomUUID()];
    const held = i === REVIEWS.length - 1;
    await db.query(
      `insert into users (id, name, email, email_verified, adult_confirmed_at, updated_at)
       values ($1, 'Asha Example', $2, true, now(), now())`,
      [userId, REVIEWER(i + 1)],
    );
    await db.query(
      `insert into enrollments (id, seller_organization_id, user_id, course_id, progress_bps, updated_at)
       values ($1, $2, $3, $4, 6000, now())`,
      [enrollmentId, course.organizationId, userId, course.id],
    );
    await db.query(
      `insert into enrollment_grants (id, enrollment_id, source, updated_at) values ($1, $2, 'FREE', now())`,
      [randomUUID(), enrollmentId],
    );
    await db.query(
      `insert into product_reviews (id, product_id, user_id, enrollment_id, source, stars, body, show_name, status, created_at, updated_at)
       values ($1, $2, $3, $4, 'FREE', $5, $6, $7, $8::"ProductReviewStatus", now() - make_interval(days => $9), now())`,
      [reviewId, course.id, userId, enrollmentId, stars, body, showName, held ? "HELD" : "PUBLISHED", 10 - i],
    );
    if (showName) {
      await db.query(
        `with notice as (
           insert into notice_versions (id, purpose, version, body)
           values ($1, 'REVIEW_NAME_PUBLIC', $2, 'An invented notice') returning id)
         insert into consent_records (id, user_id, purpose, notice_version_id, decision)
         select $3, $4, 'REVIEW_NAME_PUBLIC', id, 'GRANTED' from notice`,
        [randomUUID(), i + 1, randomUUID(), userId],
      );
    }
    // One is answered by the studio, and another one was reported.
    if (i === 1) {
      await db.query(
        `update product_reviews set answered_at = now(), answer = 'An invented answer. Thank you, both solutions are online now.',
           answered_by_id = (select user_id from memberships where organization_id = $2 and role = 'ORG_OWNER' limit 1)
         where id = $1 and exists (select 1 from memberships where organization_id = $2 and role = 'ORG_OWNER')`,
        [reviewId, course.organizationId],
      );
    }
    if (i === 3) {
      await db.query(
        `insert into product_review_reports (id, review_id, reporter_id, reason)
         select $1, $2, id, 'NOT_ABOUT_ITEM' from users where email = $3`,
        [randomUUID(), reviewId, REVIEWER(1)],
      );
    }
  }
}

const WAITER = REVIEWER(2);
const TYPED = "asha.example@demo.test";
const SAID_YES = "ravi.example@demo.test";

/** A full cohort of the reviewed course, a course with nothing on sale yet, and people who wait. All invented. */
async function prepareInterests() {
  const course = await one("reviewed course", PUBLIC_COURSE);
  if (!course) return;
  const [cohortId, enrollmentId, plannedId] = [randomUUID(), randomUUID(), randomUUID()];
  await db.query(
    `insert into cohorts (id, organization_id, course_id, name, slug, starts_at, capacity, status, updated_at)
     values ($1, $2, $3, 'Invented full cohort', 'invented-full-cohort', now() + interval '20 days', 1, 'OPEN', now())`,
    [cohortId, course.organizationId, course.id],
  );
  await db.query(
    `insert into prices (id, product_type, product_id, cohort_id, amount_minor, updated_at)
     values ($1, 'COURSE', $2, $3, 100000, now())`,
    [randomUUID(), course.id, cohortId],
  );
  await db.query(
    `insert into enrollments (id, seller_organization_id, user_id, course_id, cohort_id, updated_at)
     select $1, $2, id, $3, $4, now() from users where email = $5`,
    [enrollmentId, course.organizationId, course.id, cohortId, REVIEWER(1)],
  );
  await db.query(
    `insert into enrollment_grants (id, enrollment_id, source, updated_at) values ($1, $2, 'FREE', now())`,
    [randomUUID(), enrollmentId],
  );
  await db.query(
    `with item as (
       insert into products (id, type, organization_id, title, slug, summary, status, published_at, updated_at)
       values ($1, 'COURSE', $2, 'Invented planned course', 'invented-planned-course', 'It has no date yet.', 'PUBLISHED', now(), now())
       returning id, organization_id)
     insert into courses (id, organization_id, self_paced_enabled, updated_at) select id, organization_id, false, now() from item`,
    [plannedId, course.organizationId],
  );
  for (const [productId, cohort] of [[course.id, cohortId], [plannedId, null]]) {
    await db.query(
      `insert into product_interests (id, product_id, cohort_id, user_id, waiter_key, confirmed_at)
       select $1, $2, $3, id, id, now() from users where email = $4`,
      [randomUUID(), productId, cohort, WAITER],
    );
  }
  // One typed address with two questions, and another one that said yes to both.
  for (const [address, confirmed] of [[TYPED, false], [SAID_YES, true]] as const) {
    const waiterKey = randomUUID();
    for (const [productId, cohort] of [[course.id, cohortId], [plannedId, null]]) {
      await db.query(
        `insert into product_interests (id, product_id, cohort_id, email, waiter_key, confirmed_at)
         values ($1, $2, $3, $4, $5, case when $6::boolean then now() end)`,
        [randomUUID(), productId, cohort, address, waiterKey, confirmed],
      );
    }
  }
}

const REFUSED = REVIEWER(3);

const REFUNDED_BY_US = REVIEWER(4);

/** A refund that staff refused, one that waits for them, one that they started, and a studio that was refused. All invented. */
async function prepareAnswers() {
  const course = await one("refunded course", PUBLIC_COURSE);
  if (!course) return;
  const PAID = 100_000; // Invented.
  for (const [email, refused] of [[REFUSED, true], [REVIEWER(5), false], [REFUNDED_BY_US, false]] as const) {
    const byUs = email === REFUNDED_BY_US;
    const [orderId, itemId, paymentId] = [randomUUID(), randomUUID(), randomUUID()];
    await db.query(
      `insert into orders (id, user_id, status, subtotal_minor, total_minor, billing_name, billing_email, created_at, paid_at, updated_at)
       select $1, id, 'PAID', $2, $2, name, email, now() - interval '9 days', now() - interval '9 days', now() from users where email = $3`,
      [orderId, PAID, email],
    );
    await db.query(
      `insert into order_items (id, order_id, product_id, product_type, seller_organization_id, title, unit_amount_minor,
         total_minor, refund_rule_version, fulfillment_status, refundable_until, updated_at)
       select $1, $2, p.id, 'COURSE', p.organization_id, p.title, $3, $3, 1, 'FULFILLED', now() + interval '5 days', now()
       from products p where p.id = $4`,
      [itemId, orderId, PAID, course.id],
    );
    await db.query(
      `insert into payments (id, order_id, provider, mode, provider_order_ref, amount_minor, status, captured_at, updated_at)
       values ($1, $2, 'RAZORPAY', 'TEST', $3, $4, 'CAPTURED', now() - interval '9 days', now())`,
      [paymentId, orderId, `order_answer_${orderId}`, PAID],
    );
    await db.query(
      `insert into refunds (id, payment_id, order_item_id, amount_minor, reason, note, status, refusal_reason, requested_by_id,
         decided_by_id, decided_at, created_at, updated_at)
       select $1, $2, $3, $4, $9::"RefundReason", $10, $5::"RefundStatus", $6, case when $9 = 'GOODWILL' then s.id else b.id end,
         case when $6::text is not null then s.id end, case when $6::text is not null then now() end, now() - interval '2 days', now()
       from users b, users s where b.email = $7 and s.email = $8`,
      [randomUUID(), paymentId, itemId, PAID, refused ? "REJECTED" : "REQUESTED",
        refused ? "You had finished more than 30% of the course when you asked, and the refund rules end there." : null, email, ADMIN,
        byUs ? "GOODWILL" : "WITHIN_WINDOW",
        byUs ? "The videos of this course did not play for you for a week, and you told us so. An invented example." : "I have no time for it."],
    );
  }
  const studioId = randomUUID();
  await db.query(
    `insert into organizations (id, slug, display_name, type, status, sell_status, updated_at)
     values ($1, 'refused-studio', 'Refused Studio', 'STUDIO', 'SUSPENDED', 'SUSPENDED', now())`,
    [studioId],
  );
  await db.query(
    `insert into memberships (id, organization_id, user_id, role, updated_at)
     select $1, $2, id, 'ORG_OWNER', now() from users where email = $3`,
    [randomUUID(), studioId, REFUSED],
  );
  await db.query(
    `insert into organization_decisions (id, organization_id, side, kind, reason, decided_by_id)
     select $1, $2, 'SELL', 'REFUSED', 'We could not tell from the page who teaches. Add a few words about yourself and apply again.', id
     from users where email = $3`,
    [randomUUID(), studioId, ADMIN],
  );
}

/**
 * Cohorts of the academy's course in every state, and a buyer with a seat in one that was moved, two that were cancelled, of
 * which they had finished one, and one that has started. All invented.
 */
const SEAT_BUYER = "seat-buyer@demo.test";
async function prepareCohortEnds() {
  const course = await one("academy course", STUDIO_COURSE);
  if (!course) return;
  const buyerId = randomUUID();
  await db.query(
    `insert into users (id, name, email, email_verified, adult_confirmed_at, updated_at)
     values ($1, 'Asha Example', $2, true, now(), now())`,
    [buyerId, SEAT_BUYER],
  );
  for (const [i, [name, starts, closes, reason, bought]] of (
    [
      ["Invented moved cohort", 40, 39, null, true],
      ["Invented cohort, joining closed", 12, -1, null, false],
      ["Invented cancelled cohort", 25, 24, "Invented reason. The instructor is ill for some weeks, and nobody can take the classes.", true],
      ["Invented running cohort", -3, -4, null, true],
      ["Invented cancelled cohort, finished", -20, -21, "Invented reason. The last classes can't be held.", true],
    ] as const
  ).entries()) {
    const [cohortId, priceId, orderId, itemId, enrollmentId] = Array.from({ length: 5 }, () => randomUUID());
    await db.query(
      `insert into cohorts (id, organization_id, course_id, name, slug, starts_at, enrollment_closes_at, capacity, status, cancelled_at, cancel_reason, updated_at)
       values ($1, $2, $3, $4, $5, now() + make_interval(days => $6), now() + make_interval(days => $7), 30,
         case when $8::text is null then 'OPEN'::"CohortStatus" else 'CANCELLED'::"CohortStatus" end,
         case when $8::text is not null then now() end, $8, now())`,
      [cohortId, course.organizationId, course.id, name, `invented-end-${i}`, starts, closes, reason],
    );
    await db.query(
      `insert into prices (id, product_type, product_id, cohort_id, amount_minor, updated_at)
       values ($1, 'COURSE', $2, $3, 100000, now())`,
      [priceId, course.id, cohortId],
    );
    if (!bought) continue;
    await db.query(
      `insert into orders (id, user_id, status, subtotal_minor, total_minor, billing_name, billing_email, placed_at, paid_at, created_at, updated_at)
       values ($1, $2, 'PAID', 100000, 100000, 'Asha Example', $3, now(), now(), now() - interval '20 days', now())`,
      [orderId, buyerId, SEAT_BUYER],
    );
    await db.query(
      `insert into order_items (id, order_id, product_id, product_type, cohort_id, seller_organization_id, title, price_id, unit_amount_minor,
         total_minor, refund_rule_version, refundable_until, fulfillment_status, created_at, updated_at)
       values ($1, $2, $3, 'COURSE', $4, $5, $6, $7, 100000, 100000, 1, now() - interval '6 days', 'FULFILLED', now() - interval '20 days', now())`,
      [itemId, orderId, course.id, cohortId, course.organizationId, `Example course — ${name}`, priceId],
    );
    await db.query(
      `insert into enrollments (id, seller_organization_id, user_id, course_id, cohort_id, updated_at) values ($1, $2, $3, $4, $5, now())`,
      [enrollmentId, course.organizationId, buyerId, course.id, cohortId],
    );
    await db.query(
      `insert into enrollment_grants (id, enrollment_id, source, order_item_id, updated_at) values ($1, $2, 'PURCHASE', $3, now())`,
      [randomUUID(), enrollmentId, itemId],
    );
    if (i === 4) {
      await db.query(`update enrollments set progress_bps = 10000, completed_at = now() - interval '1 day' where id = $1`, [enrollmentId]);
      await db.query(
        `insert into credentials (id, verification_code, user_id, kind, course_id, enrollment_id, holder_name, title, issuer_name, updated_at)
         values ($1, 'DEMA-CHRT-FAKE', $2, 'COURSE', $3, $4, 'Asha Example', 'Example course', 'Demo Academy', now())`,
        [randomUUID(), buyerId, course.id, enrollmentId],
      );
    }
    if (i === 0) {
      await db.query(
        `insert into cohort_moves (id, organization_id, cohort_id, from_starts_at, to_starts_at)
         select $1, organization_id, id, starts_at - interval '20 days', starts_at from cohorts where id = $2`,
        [randomUUID(), cohortId],
      );
    }
  }
}

const GRADUATE = "graduate@demo.test";
const HIDDEN = "hidden@demo.test";

/** Two invented pages that staff hid. The person of the first has changed it since. */
async function prepareHiddenPortfolios() {
  for (const [email, slug, headline, reworked] of [
    [HIDDEN, "ravi-example", "Data analyst", true],
    ["hidden2@demo.test", "meera-example", "Buy my invented course", false],
  ]) {
    const userId = randomUUID();
    await db.query(
      `insert into users (id, name, email, email_verified, adult_confirmed_at, updated_at)
       values ($1, 'Ravi Example', $2, true, now(), now())`,
      [userId, email],
    );
    await db.query(
      `insert into portfolio_profiles (id, user_id, slug, headline, visibility, shared_at, hidden_reason, hidden_by_id, hidden_at, reworked_at, updated_at)
       select $1, $2, $3, $4, 'PUBLIC', now(), 'ADVERTISING', id, now() - interval '2 days',
         case when $5::boolean then now() - interval '1 day' end, now() from users where email = $6`,
      [randomUUID(), userId, slug, headline, reworked, ADMIN],
    );
  }
}

const BLOCKED = "blocked@demo.test";

/** An invented person whose account staff blocked. */
async function prepareBlockedAccount() {
  await db.query(
    `insert into users (id, name, email, email_verified, adult_confirmed_at, banned, ban_reason, updated_at)
     values ($1, 'Kiran Example', $2, true, now(), true, $3, now())`,
    [randomUUID(), BLOCKED, blockWords("SHARING", "Five people used this invented account in one week.")],
  );
}

const BLOCKED_MENTOR = "blocked-mentor@demo.test";
const LEFT_ALONE = "asha-with-blocked-mentor@demo.test";

/**
 * Two blocked people who asked for a copy of their data: staff have made a link for one of them, who is also the mentor of a
 * project in progress. All invented. Returns the request that the link in the pictures is for.
 */
async function prepareBlockedPeople() {
  for (const [name, email, isBlocked] of [["Ravi Example", BLOCKED_MENTOR, true], ["Asha Example", LEFT_ALONE, false]]) {
    await db.query(
      `insert into users (id, name, email, email_verified, adult_confirmed_at, banned, ban_reason, updated_at)
       values ($1, $2, $3, true, now(), $4, $5, now())`,
      [randomUUID(), name, email, isBlocked, isBlocked ? blockWords("ABUSE", "An invented example.") : null],
    );
  }
  const profileId = randomUUID();
  await db.query(
    `insert into mentor_profiles (id, user_id, headline, status, updated_at)
     select $1, id, 'Backend engineer', 'ACTIVE', now() from users where email = $2`,
    [profileId, BLOCKED_MENTOR],
  );
  const like = await one(
    "project in progress",
    `select r.id from project_runs r join mentor_assignments a on a.project_run_id = r.id and a.unassigned_at is null
     where r.status = 'IN_PROGRESS' and a.role = 'PRIMARY' order by r.id limit 1`,
  );
  if (like) {
    const runId = randomUUID();
    await db.query(
      `insert into project_runs (id, seller_organization_id, project_id, user_id, source, status, project_version_id,
         mentor_kickoff_at, kickoff_outcome, started_at, due_at, updated_at)
       select $1, r.seller_organization_id, r.project_id, u.id, 'ADMIN_GRANT', 'IN_PROGRESS', r.project_version_id,
         now() - interval '10 days', 'HELD', now() - interval '12 days', now() + interval '20 days', now()
       from project_runs r, users u where r.id = $2 and u.email = $3`,
      [runId, like.id, LEFT_ALONE],
    );
    await db.query(
      `insert into mentor_assignments (id, project_run_id, mentor_profile_id, checkpoint_fee_minor, final_fee_minor, defense_fee_minor, updated_at)
       select $1, $2, $3, checkpoint_fee_minor, final_fee_minor, defense_fee_minor, now()
       from mentor_assignments where project_run_id = $4 and unassigned_at is null and role = 'PRIMARY'`,
      [randomUUID(), runId, profileId, like.id],
    );
  }
  let requestId = "";
  for (const email of [BLOCKED, BLOCKED_MENTOR]) {
    requestId = randomUUID();
    await db.query(
      `insert into privacy_requests (id, user_id, kind, status, due_at, updated_at)
       select $1, id, 'EXPORT', 'OPEN', now() + interval '12 days', now() from users where email = $2`,
      [requestId, email],
    );
  }
  await db.query(
    `insert into audit_logs (id, actor_id, actor_kind, action, entity_type, entity_id)
     select $1, id, 'ADMIN', 'privacy.copy_link_made', 'PrivacyRequest', $2 from users where email = $3`,
    [randomUUID(), requestId, ADMIN],
  );
  return requestId;
}

/** An invented person with two passed projects, a finished course, and a public page that shows them. */
async function preparePortfolio() {
  await db.query(`update feature_flags set enabled = true where key = 'portfolio'`);
  await prepareHiddenPortfolios();
  const userId = randomUUID();
  await db.query(
    `insert into users (id, name, email, email_verified, adult_confirmed_at, updated_at)
     values ($1, 'Asha Example', $2, true, now(), now())`,
    [userId, GRADUATE],
  );
  await db.query(
    `insert into portfolio_profiles (id, user_id, slug, headline, about, visibility, shared_at, updated_at)
     values ($1, $2, 'asha-example', 'Backend developer who likes small, tested services',
       E'An invented person with invented work.\n\nI build services in Go and TypeScript, and I write down why.', 'PUBLIC', now(), now())`,
    [randomUUID(), userId],
  );
  for (const [i, [label, url]] of [["Code", "https://code.example.com/asha"], ["Blog", "https://blog.example.com"]].entries()) {
    await db.query(
      `insert into portfolio_links (id, user_id, position, label, url) values ($1, $2, $3, $4, $5)`,
      [randomUUID(), userId, i + 1, label, url],
    );
  }
  await db.query(
    `with notice as (
       insert into notice_versions (id, purpose, version, body)
       values ($1, 'PORTFOLIO_PUBLIC', 1, 'An invented notice') returning id)
     insert into consent_records (id, user_id, purpose, notice_version_id, decision)
     select $2, $3, 'PORTFOLIO_PUBLIC', id, 'GRANTED' from notice`,
    [randomUUID(), randomUUID(), userId],
  );
  // Copies of passed projects of the seed. One hides its scores.
  const { rows: runs } = await db.query<Row>(
    `select distinct on (project_id) id from project_runs where status = 'PASSED' order by project_id, id limit 2`,
  );
  let position = 0;
  const show = async (credentialId: string, workUrl: string | null) => {
    position += 1;
    await db.query(
      `insert into portfolio_items (id, user_id, credential_id, position, work_url) values ($1, $2, $3, $4, $5)`,
      [randomUUID(), userId, credentialId, position, workUrl],
    );
  };
  for (const [i, run] of runs.entries()) {
    const [runId, credentialId] = [randomUUID(), randomUUID()];
    await db.query(
      `insert into project_runs (id, seller_organization_id, project_id, user_id, source, status, project_version_id,
         mentor_kickoff_at, started_at, due_at, completed_at, final_score_bps, updated_at)
       select $1, seller_organization_id, project_id, $2, 'ADMIN_GRANT', 'PASSED', project_version_id,
         now() - interval '40 days', now() - interval '40 days', now(), now() - interval '2 days', 8600, now()
       from project_runs where id = $3`,
      [runId, userId, run.id],
    );
    await db.query(
      `insert into credentials (id, verification_code, user_id, kind, project_run_id, holder_name, title, issuer_name, grade, show_scores, issued_at, updated_at)
       select $1, $2, $3, 'PROJECT', r.id, 'Asha Example', p.title, o.display_name, '86%', $4, '2026-01-15', now()
       from project_runs r join products p on p.id = r.project_id join organizations o on o.id = r.seller_organization_id
       where r.id = $5`,
      [credentialId, `DEMA-PRJ${i + 2}-FAKE`, userId, i === 0, runId],
    );
    await show(credentialId, i === 0 ? "https://code.example.com/asha/first-project" : null);
  }
  const course = await one("portfolio course", PUBLIC_COURSE);
  if (!course) return;
  // The last one is not on the page, so the editor offers it.
  for (const [i, chosen] of [true, false].entries()) {
    const [enrollmentId, credentialId] = [randomUUID(), randomUUID()];
    const { rowCount } = await db.query(
      `insert into enrollments (id, seller_organization_id, user_id, course_id, progress_bps, completed_at, updated_at)
       select $1, p.organization_id, $2, p.id, 10000, now(), now() from products p
       where p.type = 'COURSE' and p.status = 'PUBLISHED' and p.organization_id is not null
       order by (p.id = $3) desc, p.id offset $4 limit 1`,
      [enrollmentId, userId, course.id, i],
    );
    if (!rowCount) return;
    await db.query(
      `insert into credentials (id, verification_code, user_id, kind, course_id, enrollment_id, holder_name, title, issuer_name, issued_at, updated_at)
       select $1, $2, $3, 'COURSE', e.course_id, e.id, 'Asha Example', p.title, o.display_name, '2026-01-10', now()
       from enrollments e join products p on p.id = e.course_id join organizations o on o.id = p.organization_id where e.id = $4`,
      [credentialId, `DEMA-CRS${i + 2}-FAKE`, userId, enrollmentId],
    );
    if (chosen) await show(credentialId, null);
  }
}

/** The project whose page is photographed. */
const PUBLIC_PROJECT = `
  select p.id, o.id as "organizationId", o.slug as tenant, p.slug from products p join organizations o on o.id = p.organization_id
  where p.type = 'PROJECT' and p.status = 'PUBLISHED'
  order by (select count(*) from project_runs i where i.project_id = p.id) desc limit 1`;

/**
 * Sixty invented people for the pages with numbers, spread over eleven months. Their addresses don't end in `.test`,
 * because people with such an address are not counted. All or nothing: without them the pages show nought.
 */
async function prepareNumbers() {
  const course = await one("course for the numbers", PUBLIC_COURSE);
  const project = await one("project for the numbers", PUBLIC_PROJECT);
  if (!course) return;
  const { rows: lessons } = await db.query<Row>(
    `select l.id from lessons l join course_sections s on s.id = l.section_id
     where l.course_id = $1 and l.archived_at is null and s.archived_at is null order by s.position, s.id, l.position, l.id`,
    [course.id],
  );
  const PAID = 100_000; // Invented.
  await db.query("begin");
  try {
    const account = async (kind: string) => {
      await db.query(
        `insert into ledger_accounts (id, owner_kind, kind) values ($1, 'PLATFORM', $2::"LedgerAccountKind") on conflict do nothing`,
        [randomUUID(), kind],
      );
      const { rows } = await db.query<Row>(
        `select id from ledger_accounts where owner_kind = 'PLATFORM' and kind = $1::"LedgerAccountKind" and currency = 'INR'`,
        [kind],
      );
      return rows[0]!.id;
    };
    const [cash, revenue] = [await account("GATEWAY_CLEARING"), await account("PLATFORM_REVENUE")];
    for (let n = 1; n <= 60; n++) {
      const day = (after: number) => new Date(Date.now() - n * 5.5 * 86_400_000 + after * 86_400_000).toISOString();
      const [userId, confirmed] = [randomUUID(), n % 10 !== 0];
      const inCart = confirmed && n % 3 !== 0;
      const [ordered, paid] = [inCart && n % 4 !== 0, inCart && n % 2 === 1];
      await db.query(
        `insert into users (id, name, email, email_verified, adult_confirmed_at, created_at, updated_at)
         values ($1, 'Invented Person', $2, $3, $4, $4, now())`,
        [userId, `invented-${n}@example.com`, confirmed, day(0)],
      );
      if (inCart) {
        await db.query(
          `insert into carts (id, user_id, status, created_at, updated_at) values ($1, $2, 'ABANDONED', $3, now())`,
          [randomUUID(), userId, day(1)],
        );
      }
      const itemId = randomUUID();
      if (ordered) {
        const [orderId, paymentId] = [randomUUID(), randomUUID()];
        await db.query(
          `insert into orders (id, user_id, status, subtotal_minor, total_minor, billing_name, billing_email, created_at, paid_at, updated_at)
           values ($1, $2, $3::"OrderStatus", $4, $4, 'Invented Person', $5, $6, $7, now())`,
          [orderId, userId, paid ? "PAID" : "EXPIRED", PAID, `invented-${n}@example.com`, day(2), paid ? day(2) : null],
        );
        await db.query(
          `insert into order_items (id, order_id, product_id, product_type, seller_organization_id, title, unit_amount_minor,
             total_minor, refund_rule_version, fulfillment_status, updated_at)
           select $1, $2, p.id, 'COURSE', p.organization_id, p.title, $3, $3, 1, $4::"FulfillmentStatus", now()
           from products p where p.id = $5`,
          [itemId, orderId, PAID, paid ? "FULFILLED" : "PENDING", course.id],
        );
        await db.query(
          `insert into payments (id, order_id, provider, mode, provider_order_ref, amount_minor, status, captured_at, updated_at)
           values ($1, $2, 'RAZORPAY', 'LIVE', $3, $4, $5::"PaymentStatus", $6, now())`,
          [paymentId, orderId, `order_invented_${n}`, PAID, paid ? "CAPTURED" : "CREATED", paid ? day(2) : null],
        );
        if (paid) {
          const saleId = randomUUID();
          await db.query(
            `insert into ledger_transactions (id, kind, idempotency_key, payment_id, order_item_id, posted_at)
             values ($1, 'SALE', $2, $3, $4, $5)`,
            [saleId, `invented-sale:${n}`, paymentId, itemId, day(2)],
          );
          await db.query(
            `insert into ledger_entries (id, transaction_id, account_id, direction, amount_minor)
             values ($1, $3, $4, 'DEBIT', $6), ($2, $3, $5, 'CREDIT', $6)`,
            [randomUUID(), randomUUID(), saleId, cash, revenue, PAID],
          );
        }
      }
      // The buyers study what they paid for, and some others the same course for free.
      if (paid || (confirmed && !inCart)) {
        const enrollmentId = randomUUID();
        const done = Math.round((lessons.length * (n % 5)) / 4);
        const finished = lessons.length > 0 && done === lessons.length;
        await db.query(
          `insert into enrollments (id, seller_organization_id, user_id, course_id, progress_bps, completed_at, activated_at, updated_at)
           values ($1, $2, $3, $4, $5, $6, $7, now())`,
          [enrollmentId, course.organizationId, userId, course.id, lessons.length ? Math.round((done * 10_000) / lessons.length) : 0,
            finished ? day(5) : null, day(2)],
        );
        await db.query(
          `insert into enrollment_grants (id, enrollment_id, source, order_item_id, updated_at)
           values ($1, $2, $3::"EnrollmentGrantSource", $4, now())`,
          [randomUUID(), enrollmentId, paid ? "PURCHASE" : "FREE", paid ? itemId : null],
        );
        for (const lesson of lessons.slice(0, done)) {
          await db.query(
            `insert into lesson_progress (id, enrollment_id, lesson_id, status, completed_at, created_at, updated_at)
             values ($1, $2, $3, 'COMPLETED', $4, $4, now())`,
            [randomUUID(), enrollmentId, lesson.id, day(3)],
          );
        }
        await db.query(
          `insert into quiz_attempts (id, quiz_id, user_id, enrollment_id, attempt_no, seed, submitted_at, score_points, max_points, updated_at)
           select gen_random_uuid(), q.id, $1, $2, 1, 1, now(), $3, 10, now()
           from quizzes q join lessons l on l.id = q.lesson_id where l.course_id = $4`,
          [userId, enrollmentId, n % 7 < 3 ? 9 : 5, course.id],
        );
      }
      if (project && n % 3 === 0) {
        const status = ["PASSED", "IN_PROGRESS", "PASSED", "WITHDRAWN"][(n / 3) % 4]!;
        await db.query(
          `insert into project_runs (id, seller_organization_id, project_id, user_id, source, status, project_version_id,
             mentor_kickoff_at, started_at, completed_at, final_score_bps, updated_at)
           select $1, p.organization_id, p.id, $2, 'ADMIN_GRANT', $3::"ProjectRunStatus", p.published_version_id,
             now() - interval '20 days', now() - interval '20 days', $4, $5, now()
           from products p where p.id = $6 and p.published_version_id is not null`,
          [randomUUID(), userId, status, status === "PASSED" ? day(4) : null, status === "PASSED" ? 8200 : null, project.id],
        );
      }
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    skipped.push(`people for the numbers: ${String(error).split("\n")[0]}`);
  }
}

/** Somebody who bought alone: an open course with its certificate, one that ended, and two unpaid orders. */
const STUDENT = "student-lists@demo.test";
const OWN_CODE = "DEMA-OWN2-FAKE";

async function prepareStudent() {
  const { rows: courses } = await db.query<Row>(
    `select c.id, c.organization_id as "organizationId", c.title, o.slug as tenant, c.slug
     from products c join organizations o on o.id = c.organization_id
     where c.type = 'COURSE' and c.status = 'PUBLISHED' and c.visibility = 'MARKETPLACE'
       and c.slug <> 'invented-planned-course'
       and exists (select 1 from lessons l where l.course_id = c.id)
     order by (select count(*) from enrollments e where e.course_id = c.id) desc limit 2`,
  );
  const [bought, ended = bought] = courses;
  if (!bought) return;
  const userId = randomUUID();
  await db.query(
    `insert into users (id, name, email, email_verified, adult_confirmed_at, updated_at)
     values ($1, 'Asha Example', $2, true, now(), now())`,
    [userId, STUDENT],
  );
  const order = async (course: Row, status: string, expires: string) => {
    const [orderId, itemId] = [randomUUID(), randomUUID()];
    await db.query(
      `insert into orders (id, user_id, status, subtotal_minor, total_minor, billing_name, billing_email, paid_at, expires_at, updated_at)
       values ($1, $2, $3::"OrderStatus", 100000, 100000, 'Asha Example', $4,
         case when $6::boolean then now() end, now() + $5::interval, now())`,
      [orderId, userId, status, STUDENT, expires, status === "PAID"],
    );
    await db.query(
      `insert into order_items (id, order_id, product_id, product_type, seller_organization_id, title,
         unit_amount_minor, total_minor, refund_rule_version, updated_at)
       values ($1, $2, $3, 'COURSE', $4, $5, 100000, 100000, 1, now())`,
      [itemId, orderId, course.id, course.organizationId, course.title],
    );
    if (status === "PENDING_PAYMENT") {
      await db.query(
        `insert into payments (id, order_id, provider, mode, amount_minor, updated_at)
         values ($1, $2, 'RAZORPAY', 'TEST', 100000, now())`,
        [randomUUID(), orderId],
      );
    }
    return itemId;
  };
  const enrol = async (course: Row, itemId: string | null) => {
    const enrollmentId = randomUUID();
    await db.query(
      `insert into enrollments (id, seller_organization_id, user_id, course_id, progress_bps, completed_at, updated_at)
       values ($1, $2, $3, $4, $5, case when $5 = 10000 then now() end, now())`,
      [enrollmentId, course.organizationId, userId, course.id, itemId ? 10000 : 3000],
    );
    await db.query(
      `insert into enrollment_grants (id, enrollment_id, source, order_item_id, starts_at, expires_at, updated_at)
       values ($1, $2, $3::"EnrollmentGrantSource", $4, now() - interval '30 days', $5, now())`,
      [randomUUID(), enrollmentId, itemId ? "PURCHASE" : "FREE", itemId, itemId ? null : new Date(Date.now() - 86_400_000)],
    );
    return enrollmentId;
  };
  const enrollmentId = await enrol(bought, await order(bought, "PAID", "0 minutes"));
  if (ended !== bought) await enrol(ended!, null);
  await order(ended!, "EXPIRED", "-1 day");
  await order(ended!, "PENDING_PAYMENT", "3 hours");
  // Older than the seed's own, which other pictures take as the newest.
  await db.query(
    `insert into credentials (id, verification_code, user_id, kind, course_id, enrollment_id, holder_name, title, issuer_name, issued_at, updated_at)
     values ($1, $2, $3, 'COURSE', $4, $5, 'Asha Example', $6, 'Demo Academy', now() - interval '200 days', now())`,
    [randomUUID(), OWN_CODE, userId, bought.id, enrollmentId, bought.title],
  );

  const learner = (name: string, route: string, path = route, mobile = false) =>
    add({ area: "learner", name, route, path, email: STUDENT, mobile });
  learner("home-bought-alone", "/learn", "/learn", true);
  learner("my-courses", "/learn/courses", "/learn/courses", true);
  learner("my-certificates", "/learn/certificates");
  learner("orders-unpaid", "/learn/orders", "/learn/orders", true);
  learner("course-with-certificate", "/learn/courses/[courseId]", `/learn/courses/${bought.id}`);
  add({
    area: "marketing",
    name: "course-detail-owned",
    route: "/courses/[tenantSlug]/[courseSlug]",
    path: `/courses/${bought.tenant}/${bought.slug}`,
    email: STUDENT,
    mobile: true,
  });
  add({ area: "marketing", name: "verify-code-own", route: "/verify/[code]", path: `/verify/${OWN_CODE}`, email: STUDENT });
  add({ area: "mentor", name: "apply", route: "/mentor", path: "/mentor", email: STUDENT });
}

async function prepareData() {
  // Throwaway rows the demo seed does not create. Ids and `updated_at` have no database default.
  await db.query(
    `insert into users (id, name, email, email_verified, adult_confirmed_at, updated_at)
     values ($1, 'New Person', $2, true, now(), now())
     on conflict (email) do nothing`,
    [randomUUID(), NEWCOMER],
  );
  await db.query(
    `insert into users (id, name, email, email_verified, adult_confirmed_at, role, updated_at)
     values ($1, 'New Staff', $2, true, now(), 'ADMIN', now())
     on conflict (email) do nothing`,
    [randomUUID(), NEW_STAFF],
  );
  for (const [slug, inviter, token] of [
    ["acme", "priya@acme.test", INVITE_TOKEN],
    ["nalanda", "registrar@nalanda.test", COLLEGE_INVITE_TOKEN],
  ]) {
    await db.query(
      `insert into invitations (id, organization_id, email, role, token_hash, expires_at, inviter_id, updated_at)
       select $1, o.id, $2, 'ORG_STUDENT', $3, now() + interval '3 days', u.id, now()
       from organizations o, users u where o.slug = $4 and u.email = $5
       on conflict do nothing`,
      [randomUUID(), NEWCOMER, createHash("sha256").update(token).digest("hex"), slug, inviter],
    );
  }
  await db.query(
    `insert into notice_settings (user_id, updated_at) select id, now() from users where email = $1 on conflict do nothing`,
    [NEWCOMER],
  );
  await db.query(
    `insert into notice_preferences (id, user_id, kind, channel, enabled, changed_from)
     select gen_random_uuid(), id, 'daily-summary', 'EMAIL', true, 'PAGE' from users where email = $1 on conflict do nothing`,
    [NEWCOMER],
  );
  // Two devices with messages in the browser.
  for (const agent of ["Mozilla/5.0 (Linux; Android 15) Chrome/130.0 Mobile", "Mozilla/5.0 (Windows NT 10.0) Firefox/140.0"]) {
    const session = randomUUID();
    await db.query(
      `insert into sessions (id, token, user_id, expires_at, user_agent, updated_at)
       select $1, $2, id, now() + interval '6 days', $3, now() from users where email = $4`,
      [session, randomUUID(), agent, SEEDED("learner1")],
    );
    await db.query(
      `insert into browser_subscriptions (id, user_id, session_id, endpoint, p256dh, auth)
       select gen_random_uuid(), id, $1, $2, 'x', 'x' from users where email = $3`,
      [session, `https://fcm.googleapis.com/fcm/send/${session}`, SEEDED("learner1")],
    );
  }
  // More unread notices than the bell counts.
  await db.query(
    `insert into notifications (id, user_id, category, title, body, action_url)
     select gen_random_uuid(), u.id, 'PROJECT', 'Your project is due soon', 'An example project is due on 12 May 2027.', '/learn/projects'
     from users u, generate_series(1, 10) where u.email = $1`,
    [SEEDED("learner1")],
  );
  // Formatted text, and a lesson that opens without an account.
  const FORMATTED =
    "# What you build\n\nA small **queue**, step by step:\n\n- one producer\n- two consumers\n\n" +
    "Start with `npm install`, then read the [guide](https://example.com/guide).\n\n```\nqueue.push(job);\n```";
  await db.query(
    `update courses c set description = $1 from organizations o
     where o.id = c.organization_id and o.slug = 'demo-academy'`,
    [FORMATTED],
  );
  await db.query(
    `update lessons set is_free_preview = true, body = $1 where id = (
       select l.id from lessons l
       join products p on p.id = l.course_id and p.status = 'PUBLISHED' and p.visibility = 'MARKETPLACE'
       where l.type = 'ARTICLE' and l.archived_at is null order by l.id limit 1)`,
    [FORMATTED],
  );
  await db.query(
    `insert into users (id, name, email, email_verified, adult_confirmed_at, updated_at)
     values ($1, 'New Applicant', $2, true, now(), now())
     on conflict (email) do nothing`,
    [randomUUID(), APPLICANT],
  );
  await db.query(
    `insert into organizations (id, slug, display_name, type, status, updated_at)
     values ($1, 'applicant-studio', 'Applicant Studio', 'STUDIO', 'APPLIED', now())`,
    [randomUUID()],
  );
  for (const [slug, role] of [["applicant-studio", "ORG_OWNER"], ["nalanda", "ORG_STUDENT"]]) {
    await db.query(
      `insert into memberships (id, organization_id, user_id, role, updated_at)
       select $1, o.id, u.id, $2::"OrganizationRole", now() from organizations o, users u where o.slug = $3 and u.email = $4`,
      [randomUUID(), role, slug, APPLICANT],
    );
  }
  await db.query(
    `insert into mentor_profiles (id, user_id, headline, updated_at)
     select $1, id, 'Backend engineer', now() from users where email = $2`,
    [randomUUID(), APPLICANT],
  );
  // A report whose file has been deleted after its time.
  await db.query(
    `insert into report_exports (id, organization_id, kind, status, row_count, completed_at, created_at, updated_at)
     select $1, id, 'COMPLETION', 'READY', 12, now() - interval '31 days', now() - interval '31 days', now()
     from organizations where slug = 'nalanda'`,
    [randomUUID()],
  );
  // Requests about personal data: one erasure that waits, one that something holds up, a correction and a complaint.
  await db.query(`update feature_flags set enabled = true where key = 'privacy-requests'`);
  for (const [email, kind, status, starts, blockers] of [
    [NEWCOMER, "ERASE", "WAITING_PERIOD", "7 days", "{}"],
    [APPLICANT, "ERASE", "BLOCKED", "-2 days", "{ONLY_OWNER}"],
    [SEEDED("learner2"), "CORRECT", "OPEN", null, "{}"],
  ]) {
    await db.query(
      `insert into privacy_requests (id, user_id, kind, status, due_at, starts_at, blocked_by, updated_at)
       select $1, id, $2::"PrivacyRequestKind", $3::"PrivacyRequestStatus", now() + interval '20 days', now() + $4::interval,
         $5::"PrivacyBlocker"[], now()
       from users where email = $6`,
      [randomUUID(), kind, status, starts, blockers, email],
    );
  }
  await db.query(
    `insert into complaints (id, number, kind, name, email, text, acknowledge_by, resolve_by, updated_at)
     values ($1, 'C-DEMO-DATA', 'PERSONAL_DATA', 'New Person', $2, 'Please send me everything you have about me.',
       now() + interval '2 days', now() + interval '1 month', now())`,
    [randomUUID(), NEWCOMER],
  );
  // A contract that waits for its payment, with its proforma. Everything in it is invented.
  const contractId = randomUUID();
  await db.query(
    `insert into licenses (id, organization_id, kind, seats, starts_at, ends_at, scope_all, confirmed_value_minor, updated_at)
     select $1, o.id, 'CATALOG', 40, now(), now() + interval '180 days', true, 1000000, now()
     from organizations o where o.slug = 'nalanda'`,
    [contractId],
  );
  await db.query(
    `insert into proformas (id, organization_id, license_id, number, issued_at, due_at, seller_legal_name, seller_address,
       seller_cin, seller_email, seller_phone, seller_website, bank_account_name, bank_name, bank_account_number, bank_ifsc,
       buyer_name, buyer_address, purchase_order_ref, description, total_minor)
     select $1, l.organization_id, l.id, 'PRO-2627-999999', now(), now() + interval '20 days', 'Demo Supplier', '1 Demo Street',
       'U00000XX0000XXX000000', 'billing@demo.test', '+91 00000 00000', 'demo.test', 'Demo Supplier', 'Demo Bank', '000000000000',
       'DEMO0000000', 'Demo College Trust', E'2 College Road, Demo City 000000\nBihar', 'PO-1', 'Access to courses for 40 students', 1000000
     from licenses l where l.id = $2`,
    [randomUUID(), contractId],
  );
}

const PAUSED_MENTOR = "paused-mentor@demo.test";
const REFUSED_MENTOR = "refused-mentor@demo.test";
const REVOKED_CODE = "DEMQ-REVK-2345";
/** Whom staff look up. */
const LOOKED_UP = SEEDED("learner2");

/** What staff look after: a paused and a refused mentor, a coupon, a certificate that was taken back, a failed payment message. */
async function prepareStaffTools() {
  for (const [name, email, headline, status, reason] of [
    ["Paused Mentor", PAUSED_MENTOR, "Data engineer", "PAUSED", null],
    ["Refused Applicant", REFUSED_MENTOR, "Frontend engineer", "REFUSED", "Your profile shows no project that is in use. Send us a link to one."],
  ]) {
    await db.query(
      `insert into users (id, name, email, email_verified, adult_confirmed_at, updated_at) values ($1, $2, $3, true, now(), now())
       on conflict (email) do nothing`,
      [randomUUID(), name, email],
    );
    await db.query(
      `insert into mentor_profiles (id, user_id, headline, status, decision_reason, updated_at)
       select $1, id, $2, $3::"MentorStatus", $4, now() from users where email = $5`,
      [randomUUID(), headline, status, reason, email],
    );
  }
  await db.query(
    `insert into coupons (id, code, name, discount_type, percent_bps, max_redemptions, ends_at, updated_at)
     values ($1, 'DEMO-SPRING', 'An invented campaign', 'PERCENT', 1000, 50, now() + interval '30 days', now())`,
    [randomUUID()],
  );
  await db.query(
    `insert into credentials (id, verification_code, user_id, kind, course_id, holder_name, title, issuer_name, revoked_at, revoke_reason, updated_at)
     select $1, $2, u.id, 'COURSE', p.id, u.name, p.title, 'Demo Academy', now(), 'The work, or a large part of it, was copied from somebody else. An invented example.', now()
     from users u, (select id, title from products where type = 'COURSE' order by id limit 1) p where u.email = $3`,
    [randomUUID(), REVOKED_CODE, LOOKED_UP],
  );
  await db.query(
    `insert into webhook_events (id, provider, mode, event_ref, event_type, signature_valid, raw_body, status, attempts, error, received_at, last_attempted_at)
     values ($1, 'RAZORPAY', 'TEST', 'evt_demo_failed', 'order.paid', true, '{}', 'FAILED', 1,
       'PERMANENT: captured amount does not match the order: paid 99901 INR, expected 99900 INR', now() - interval '2 days', now() - interval '2 days')`,
    [randomUUID()],
  );
}

async function buildTargets(copyRequestId: string) {
  const LEARNER = SEEDED("learner1");
  const reviewed = await one("reviewed course", PUBLIC_COURSE);

  // ── Pages that are not there ───────────────────────────────────────
  const missing = (area: Target["area"], name: string, path: string, email?: string) =>
    add({ area, name, route: path, path, email, mobile: true, notFound: true });
  missing("marketing", "not-found", "/no-such-page");
  missing("marketing", "not-found-course", "/courses/demo-academy/no-such-course");

  // ── Public ─────────────────────────────────────────────────────────
  const pub = (name: string, route: string, path = route, mobile = false) =>
    add({ area: "marketing", name, route, path, mobile });
  pub("home", "/", "/", true);
  pub("courses", "/courses", "/courses", true);
  // The article is scripts/ci/invented-article.md, which only the workflow's runner builds.
  pub("blog", "/blog", "/blog", true);
  pub("blog-article", "/blog/[name]", "/blog/invented-article", true);
  pub("projects", "/projects", "/projects", true);
  pub("pricing", "/pricing", "/pricing", true);
  pub("cart-signed-out", "/cart");
  pub("contact", "/contact");
  pub("privacy", "/privacy");
  pub("terms", "/terms");
  pub("refund-policy", "/refund-policy");
  pub("complaints", "/complaints", "/complaints", true);
  pub("content-removal", "/content-removal");
  pub("how-reviews-work", "/how-reviews-work", "/how-reviews-work", true);
  pub("delivery", "/delivery");
  pub("about", "/about");
  pub("verify", "/verify");
  pub("sign-in", "/sign-in", "/sign-in", true);
  pub("sign-up", "/sign-up");
  pub("forgot-password", "/forgot-password");
  pub("reset-password", "/reset-password", "/reset-password?token=invalid-token");
  pub("two-factor", "/two-factor");

  addDynamic(
    await one("public course", PUBLIC_COURSE),
    { area: "marketing", name: "course-detail", route: "/courses/[tenantSlug]/[courseSlug]", mobile: true },
    (r) => `/courses/${r.tenant}/${r.slug}`,
  );
  addDynamic(
    await one(
      "free preview lesson",
      `select o.slug as tenant, p.slug, l.id from lessons l
       join products p on p.id = l.course_id and p.status = 'PUBLISHED' and p.visibility = 'MARKETPLACE'
       join organizations o on o.id = l.organization_id
       where l.is_free_preview and l.type = 'ARTICLE' and l.archived_at is null
       order by (l.body like '# What you build%') desc nulls last limit 1`,
    ),
    {
      area: "marketing",
      name: "lesson-preview",
      route: "/courses/[tenantSlug]/[courseSlug]/lessons/[lessonId]",
      mobile: true,
    },
    (r) => `/courses/${r.tenant}/${r.slug}/lessons/${r.id}`,
  );
  const publicProject = await one("public project", PUBLIC_PROJECT);
  addDynamic(
    publicProject,
    { area: "marketing", name: "project-detail", route: "/projects/[tenantSlug]/[projectSlug]" },
    (r) => `/projects/${r.tenant}/${r.slug}`,
  );
  // "Notify me": a course with nothing on sale yet, as a visitor and as somebody who waits already.
  const planned = await one(
    "planned course",
    `select o.slug as tenant, p.slug from products p join organizations o on o.id = p.organization_id
     where p.slug = 'invented-planned-course'`,
  );
  for (const [name, email] of [["course-notify-me", undefined], ["course-notify-me-waiting", WAITER]] as const) {
    addDynamic(
      planned,
      { area: "marketing", name, route: "/courses/[tenantSlug]/[courseSlug]", email, mobile: true },
      (r) => `/courses/${r.tenant}/${r.slug}`,
    );
  }
  // As `interestToken` in src/lib/interests/links.ts makes them, which only the server can load.
  const interest = async (purpose: string, email: string) => {
    const row = await one("typed address", `select waiter_key as key from product_interests where email = $1`, [email]);
    return `${row?.key}.${createHmac("sha256", secret).update(`interest-${purpose}:${row?.key}`).digest("base64url")}`;
  };
  pub("notify-me-confirm", "/notify-me/[token]", `/notify-me/${await interest("confirm", TYPED)}`, true);
  pub("notify-me-confirmed", "/notify-me/[token]", `/notify-me/${await interest("confirm", SAID_YES)}`);
  pub("notify-me-stop", "/notify-me/stop/[token]", `/notify-me/stop/${await interest("stop", SAID_YES)}`, true);
  pub("notify-me-stopped", "/notify-me/stop/stopped");
  // As `tokenFor` in src/lib/privacy/copy-link.ts makes it.
  const copyEnds = Date.now() + 47 * 3_600_000;
  const copySignature = createHmac("sha256", secret)
    .update(`data-copy:${copyRequestId}:${copyEnds}:${BLOCKED_MENTOR}`)
    .digest("base64url");
  pub("data-copy", "/data-copy/[token]", `/data-copy/${copyRequestId}.${copyEnds}.${copySignature}`, true);
  pub("data-copy-ended", "/data-copy/ended", "/data-copy/ended", true);
  add({ area: "marketing", name: "storefront", route: "/c/[tenantSlug]", path: "/c/demo-academy", mobile: true });
  const credential = await one(
    "credential",
    `select verification_code as code from credentials where revoked_at is null order by issued_at desc limit 1`,
  );
  addDynamic(credential, { area: "marketing", name: "verify-code", route: "/verify/[code]" }, (r) => `/verify/${r.code}`);
  addDynamic(
    credential,
    { area: "marketing", name: "certificate", route: "/verify/[code]/certificate" },
    (r) => `/verify/${r.code}/certificate`,
  );
  pub("portfolio", "/p/[slug]", "/p/asha-example", true);
  missing("marketing", "portfolio-hidden", "/p/no-such-portfolio");
  add({
    area: "marketing",
    name: "accept-invitation",
    route: "/accept-invitation/[id]",
    path: `/accept-invitation/${INVITE_TOKEN}`,
    email: NEWCOMER,
  });
  add({
    area: "marketing",
    name: "accept-invitation-college",
    route: "/accept-invitation/[id]",
    path: `/accept-invitation/${COLLEGE_INVITE_TOKEN}`,
    email: NEWCOMER,
    mobile: true,
  });
  // As `stopToken` in src/lib/notices/stop-links.ts makes it, which only the server can load.
  const learnerId = await userByEmail(LEARNER);
  for (const [name, kind] of [["unsubscribe", "due-soon"], ["unsubscribe-summary", "daily-summary"]] as const) {
    const signature = createHmac("sha256", secret).update(`notice-stop:${learnerId}:${kind}`).digest("base64url");
    pub(name, "/unsubscribe/[token]", `/unsubscribe/${learnerId}.${kind}.${signature}`, true);
  }
  pub("unsubscribe-stopped", "/unsubscribe/stopped");
  // The demo seed's passed project.
  const PROJECT_CODE = "PRJ2-DEMA-7KXW";
  pub("verify-project", "/verify/[code]", `/verify/${PROJECT_CODE}`, true);
  pub("certificate-project", "/verify/[code]/certificate", `/verify/${PROJECT_CODE}/certificate`);
  add({ area: "marketing", name: "onboarding", route: "/onboarding", path: "/onboarding", email: NEWCOMER });
  add({ area: "marketing", name: "onboarding-applied", route: "/onboarding", path: "/onboarding", email: APPLICANT, mobile: true });
  add({ area: "marketing", name: "onboarding-refused", route: "/onboarding", path: "/onboarding", email: REFUSED, mobile: true });
  add({
    area: "marketing",
    name: "invitations",
    route: "/invitations",
    path: "/invitations?next=/courses",
    email: NEWCOMER,
    mobile: true,
  });

  // ── Learner ────────────────────────────────────────────────────────
  const learn = (name: string, route: string, email = LEARNER, mobile = false) =>
    add({ area: "learner", name, route, path: route, email, mobile });
  learn("home", "/learn", LEARNER, true);
  learn("home-invited", "/learn", NEWCOMER, true);
  learn("classes", "/learn/classes", LEARNER, true);
  addDynamic(
    await one(
      "live class",
      `select u.email, s.id from live_sessions s
       join enrollments e on e.cohort_id = s.cohort_id join users u on u.id = e.user_id
       -- A class that is open now would send the browser on to the meeting.
       where s.status = 'SCHEDULED' and s.scheduled_start_at > now() + interval '1 hour'
       order by s.scheduled_start_at limit 1`,
    ),
    { area: "learner", name: "join-class", route: "/join/[id]", mobile: true },
    (r) => `/join/${r.id}`,
  );
  learn("projects", "/learn/projects");
  learn("programs", "/learn/programs", "aditi@nalanda.test");
  learn("orders", "/learn/orders");
  learn("orders-refund-refused", "/learn/orders", REFUSED, true);
  learn("orders-cohort-ends", "/learn/orders", SEAT_BUYER, true);
  learn("orders-refund-by-us", "/learn/orders", REFUNDED_BY_US, true);
  learn("notifications", "/learn/notifications");
  learn("community", "/learn/community");
  learn("org", "/learn/org", "arjun@acme.test");
  learn("billing", "/billing");
  learn("account", "/account", LEARNER, true);
  learn("account-password", "/account/password");
  // An account with no password sees how to set one.
  learn("account-password-google", "/account/password", NEWCOMER);
  learn("account-email", "/account/email");
  learn("account-devices", "/account/devices");
  learn("account-notifications", "/account/notifications", LEARNER, true);
  // An iPhone that has not put the site on its home screen, and a browser that has not been asked yet.
  add({
    area: "learner", name: "account-notifications-iphone", route: "/account/notifications", path: "/account/notifications",
    email: APPLICANT, mobile: true,
    before: `delete window.PushManager; Object.defineProperty(navigator, "userAgent", { get: () => "iPhone" });`,
  });
  add({
    area: "learner", name: "account-notifications-allow", route: "/account/notifications", path: "/account/notifications",
    email: APPLICANT, mobile: true,
    before: `Object.defineProperty(Notification, "permission", { get: () => "default" });`,
  });
  // Without quiet hours, and with one email a day.
  learn("account-notifications-summary", "/account/notifications", NEWCOMER);
  learn("account-consent", "/account/consent");
  learn("account-data", "/account/data", LEARNER, true);
  learn("account-data-erasure-waiting", "/account/data", NEWCOMER, true);
  learn("account-data-erasure-held-up", "/account/data", APPLICANT);
  add({ area: "learner", name: "cart", route: "/cart", path: "/cart", email: LEARNER, mobile: true });

  const prefer = `(u.email = '${LEARNER}') desc, u.email`;
  const enrolled = `exists (select 1 from enrollment_grants g where g.enrollment_id = e.id and g.revoked_at is null)`;
  addDynamic(
    await one(
      "learner course",
      `select u.email, e.course_id as "courseId" from enrollments e join users u on u.id = e.user_id
       where ${enrolled}
       order by ${prefer}, e.progress_bps desc limit 1`,
    ),
    { area: "learner", name: "course-player", route: "/learn/courses/[courseId]", mobile: true },
    (r) => `/learn/courses/${r.courseId}`,
  );
  addDynamic(
    await one(
      "learner quiz",
      `select u.email, e.course_id as "courseId", l.id as "lessonId" from enrollments e
       join users u on u.id = e.user_id
       join lessons l on l.course_id = e.course_id and l.type = 'QUIZ'
       join quizzes q on q.lesson_id = l.id
       where ${enrolled}
       order by ${prefer} limit 1`,
    ),
    { area: "learner", name: "quiz", route: "/learn/courses/[courseId]/quiz/[lessonId]" },
    (r) => `/learn/courses/${r.courseId}/quiz/${r.lessonId}`,
  );
  const thread = await one(
    "learner thread",
    `select u.email, d.course_id as "courseId", d.id from discussion_threads d
     join enrollments e on e.course_id = d.course_id
     join users u on u.id = e.user_id
     where d.status <> 'REMOVED' and ${enrolled}
     order by ${prefer}, d.reply_count desc limit 1`,
  );
  addDynamic(
    thread,
    { area: "learner", name: "discussions", route: "/learn/courses/[courseId]/discussions" },
    (r) => `/learn/courses/${r.courseId}/discussions`,
  );
  addDynamic(
    thread,
    { area: "learner", name: "thread", route: "/learn/courses/[courseId]/discussions/[threadId]" },
    (r) => `/learn/courses/${r.courseId}/discussions/${r.id}`,
  );
  addDynamic(
    await one(
      "program enrollment",
      `select u.email, p.id from program_enrollments p join users u on u.id = p.user_id
       order by (u.email = 'aditi@nalanda.test') desc, u.email limit 1`,
    ),
    { area: "learner", name: "program-detail", route: "/learn/programs/[programEnrollmentId]" },
    (r) => `/learn/programs/${r.id}`,
  );
  addDynamic(
    await one(
      "project instance",
      `select u.email, i.id from project_runs i join users u on u.id = i.user_id
       order by (select count(*) from step_submissions m where m.project_run_id = i.id) desc,
         ${prefer} limit 1`,
    ),
    { area: "learner", name: "project-detail", route: "/learn/projects/[instanceId]" },
    (r) => `/learn/projects/${r.id}`,
  );
  addDynamic(
    await one(
      "kickoff",
      `select u.email, i.id from project_runs i join users u on u.id = i.user_id
       -- One that can be joined now would send the browser on to the meeting.
       order by (i.mentor_kickoff_at > now() + interval '1 day') desc nulls last, ${prefer} limit 1`,
    ),
    { area: "learner", name: "join-kickoff", route: "/join/kickoff/[id]", mobile: true },
    (r) => `/join/kickoff/${r.id}`,
  );
  // Its next one is in two days, so the page says so and does not send the browser on.
  addDynamic(
    await one(
      "defense",
      `select u.email, i.id from project_runs i join users u on u.id = i.user_id where u.email = $1`,
      [SEEDED("defense-repeat")],
    ),
    { area: "learner", name: "join-defense", route: "/join/defense/[id]", mobile: true },
    (r) => `/join/defense/${r.id}`,
  );

  /** The one project of a student of the demo seed (prisma/seeds/screen-states.ts and defense-states.ts). */
  const runOf = (email: string) =>
    one(
      `project of ${email}`,
      `select u.email, i.id from project_runs i join users u on u.id = i.user_id where u.email = $1`,
      [email],
    );
  for (const [name, local, mobile] of [
    ["project-kickoff-now", "kickoff-now", true],
    ["project-in-review", "review-waiting", false],
    ["project-overdue", "overdue", false],
    ["project-passed", "learner1", true],
    ["project-failed-appeal", "appeal", false],
    ["project-defense-to-plan", "defense-plan", false],
    ["project-defense-now", "defense-now", true],
    ["project-defense-repeat", "defense-repeat", false],
  ] as const) {
    addDynamic(
      await runOf(SEEDED(local)),
      { area: "learner", name, route: "/learn/projects/[instanceId]", mobile },
      (r) => `/learn/projects/${r.id}`,
    );
  }

  addDynamic(
    await one(
      "invoice",
      `select u.email, i.id from invoices i join orders o on o.id = i.order_id join users u on u.id = o.user_id
       order by (i.kind = 'CREDIT_NOTE'), ${prefer} limit 1`,
    ),
    { area: "learner", name: "invoice", route: "/invoices/[invoiceId]", mobile: true },
    (r) => `/invoices/${r.id}`,
  );

  // Someone with a review, and someone whose review waits for staff.
  add({ area: "learner", name: "reviews", route: "/learn/reviews", path: "/learn/reviews", email: REVIEWER(1) });
  for (const [name, n] of [["review-form", 1], ["review-held", 6]] as const) {
    addDynamic(
      reviewed && { id: reviewed.id! },
      { area: "learner", name, route: "/learn/reviews/[productId]", email: REVIEWER(n), mobile: true },
      (r) => `/learn/reviews/${r.id}`,
    );
  }

  learn("portfolio", "/learn/portfolio", GRADUATE, true);
  learn("portfolio-new", "/learn/portfolio", NEWCOMER, true);
  learn("portfolio-hidden-by-staff", "/learn/portfolio", HIDDEN, true);
  learn("portfolio-preview", "/learn/portfolio/preview", GRADUATE);

  // ── Studio ─────────────────────────────────────────────────────────
  const CREATOR = SEEDED("northwind-owner");
  const studio = (name: string, suffix: string, mobile = false) =>
    add({
      area: "studio",
      name,
      route: `/studio/[tenantSlug]${suffix}`,
      path: `/studio/northwind-studio${suffix}`,
      email: CREATOR,
      mobile,
    });
  add({ area: "studio", name: "index", route: "/studio", path: "/studio", email: CREATOR });
  missing("studio", "not-found", "/studio/northwind-studio/courses/00000000-0000-7000-8000-000000000000", CREATOR);
  studio("home", "", true);
  studio("courses", "/courses", true);
  studio("course-new", "/courses/new");
  studio("projects", "/projects");
  studio("project-new", "/projects/new");
  studio("cohorts", "/cohorts");
  studio("coupons", "/coupons");
  studio("earnings", "/earnings");
  studio("grading", "/grading");
  studio("members", "/members");
  studio("settings", "/settings");
  add({ area: "studio", name: "home-demo-academy", route: "/studio/[tenantSlug]", path: "/studio/demo-academy", email: "owner@demo-academy.test" });

  // The studio detail pages use the demo academy: its course has the quiz and the assignment.
  const OWNER = "owner@demo-academy.test";
  const studioCourse = await one(
    "studio course",
    STUDIO_COURSE,
  );
  addDynamic(
    studioCourse,
    { area: "studio", name: "course-editor", route: "/studio/[tenantSlug]/courses/[courseId]", email: OWNER },
    (r) => `/studio/demo-academy/courses/${r.id}`,
  );
  addDynamic(
    studioCourse,
    {
      area: "studio",
      name: "course-editor-settings",
      route: "/studio/[tenantSlug]/courses/[courseId]",
      email: OWNER,
      mobile: true,
      tab: "Settings",
    },
    (r) => `/studio/demo-academy/courses/${r.id}`,
  );
  for (const [name, click] of [
    ["course-editor-cohorts", undefined],
    ["course-editor-cohort-new", "Schedule cohort"],
    ["course-editor-cohort-cancel", "Cancel cohort Invented moved cohort"],
  ] as const) {
    addDynamic(
      studioCourse,
      {
        area: "studio",
        name,
        route: "/studio/[tenantSlug]/courses/[courseId]",
        email: OWNER,
        mobile: true,
        tab: "Cohorts",
        click,
      },
      (r) => `/studio/demo-academy/courses/${r.id}`,
    );
  }
  addDynamic(
    studioCourse,
    { area: "marketing", name: "course-cohort-ends", route: "/courses/[tenantSlug]/[courseSlug]", mobile: true },
    (r) => `/courses/${r.tenant}/${r.slug}`,
  );
  add({ area: "studio", name: "cohorts-ended", route: "/studio/[tenantSlug]/cohorts", path: "/studio/demo-academy/cohorts", email: OWNER, mobile: true });
  for (const [kind, table] of [["quiz", "quizzes"], ["assignment", "course_assignments"]]) {
    addDynamic(
      await one(
        `studio ${kind}`,
        `select l.course_id as "courseId", l.id as "lessonId" from lessons l
         join ${table} x on x.lesson_id = l.id
         join organizations o on o.id = l.organization_id
         where o.slug = 'demo-academy' limit 1`,
      ),
      { area: "studio", name: `${kind}-editor`, route: `/studio/[tenantSlug]/courses/[courseId]/${kind}/[lessonId]`, email: OWNER },
      (r) => `/studio/demo-academy/courses/${r.courseId}/${kind}/${r.lessonId}`,
    );
  }
  addDynamic(
    await one(
      "studio project",
      `select p.id from projects p join organizations o on o.id = p.organization_id
       where o.slug = 'demo-academy' limit 1`,
    ),
    { area: "studio", name: "project-editor", route: "/studio/[tenantSlug]/projects/[projectId]", email: OWNER },
    (r) => `/studio/demo-academy/projects/${r.id}`,
  );

  addDynamic(
    await one(
      "studio with reviews",
      `select o.slug as tenant, u.email from organizations o
       join memberships m on m.organization_id = o.id and m.role = 'ORG_OWNER' and m.status = 'ACTIVE'
       join users u on u.id = m.user_id where o.id = $1 limit 1`,
      [reviewed?.organizationId],
    ),
    { area: "studio", name: "reviews", route: "/studio/[tenantSlug]/reviews" },
    (r) => `/studio/${r.tenant}/reviews`,
  );

  for (const [kind, item] of [["course", reviewed], ["project", publicProject]] as const) {
    addDynamic(
      item &&
        (await one(
          `owner of the ${kind} with numbers`,
          `select o.slug as tenant, u.email, $2::text as id from organizations o
           join memberships m on m.organization_id = o.id and m.role = 'ORG_OWNER' and m.status = 'ACTIVE'
           join users u on u.id = m.user_id where o.id = $1 limit 1`,
          [item.organizationId, item.id],
        )),
      {
        area: "studio",
        name: `${kind}-numbers`,
        route: `/studio/[tenantSlug]/${kind}s/[${kind}Id]/numbers`,
        mobile: kind === "course",
      },
      (r) => `/studio/${r.tenant}/${kind}s/${r.id}/numbers`,
    );
  }

  // ── Org portals ────────────────────────────────────────────────────
  for (const [slug, email] of [["acme", "priya@acme.test"], ["nalanda", "registrar@nalanda.test"]]) {
    const org = (name: string, suffix: string, mobile = false) =>
      add({
        area: "org",
        name: `${slug}-${name}`,
        route: `/org/[tenantSlug]${suffix}`,
        path: `/org/${slug}${suffix}`,
        email,
        mobile,
      });
    org("home", "", slug === "acme");
    org("licenses", "/licenses");
    org("programs", "/programs");
    org("reports", "/reports");
    org("roster", "/roster");
    org("settings", "/settings");
    addDynamic(
      await one(
        `${slug} license`,
        `select l.id from licenses l join organizations o on o.id = l.organization_id where o.slug = $1
         order by (select count(*) from license_seats s where s.license_id = l.id) desc limit 1`,
        [slug],
      ),
      { area: "org", name: `${slug}-license-detail`, route: "/org/[tenantSlug]/licenses/[licenseId]", email },
      (r) => `/org/${slug}/licenses/${r.id}`,
    );
    addDynamic(
      await one(
        `${slug} program`,
        `select p.id from programs p join organizations o on o.id = p.organization_id where o.slug = $1 limit 1`,
        [slug],
      ),
      { area: "org", name: `${slug}-program-detail`, route: "/org/[tenantSlug]/programs/[programId]", email },
      (r) => `/org/${slug}/programs/${r.id}`,
    );
  }

  // ── Mentor ─────────────────────────────────────────────────────────
  const mentor = await one(
    "mentor instance",
    `select u.email, a.project_run_id as id from mentor_assignments a
     join mentor_profiles m on m.id = a.mentor_profile_id and m.status = 'ACTIVE'
     join users u on u.id = m.user_id
     where a.unassigned_at is null
     order by (select count(*) from mentor_assignments x where x.mentor_profile_id = m.id) desc,
       (select count(*) from step_submissions s where s.project_run_id = a.project_run_id) desc
     limit 1`,
  );
  for (const [name, email] of [["apply", NEWCOMER], ["applied", APPLICANT]]) {
    add({ area: "mentor", name, route: "/mentor", path: "/mentor", email });
  }
  addDynamic(mentor, { area: "mentor", name: "queue", route: "/mentor", mobile: true }, () => "/mentor");
  addDynamic(
    mentor,
    { area: "mentor", name: "instance", route: "/mentor/instances/[instanceId]" },
    (r) => `/mentor/instances/${r.id}`,
  );

  for (const [name, local] of [
    ["instance-kickoff-now", "kickoff-now"],
    ["instance-review", "review-waiting"],
    ["instance-defense-to-plan", "defense-plan"],
    ["instance-defense-now", "defense-now"],
    ["instance-defense-repeat", "defense-repeat"],
  ]) {
    const run = await runOf(SEEDED(local));
    addDynamic(
      run && { ...run, email: SEEDED("mentor1") },
      { area: "mentor", name, route: "/mentor/instances/[instanceId]" },
      (r) => `/mentor/instances/${r.id}`,
    );
  }

  // ── Admin ──────────────────────────────────────────────────────────
  for (const page of ["", "tenants", "mentors", "moderation", "reviews", "complaints", "privacy", "payment-messages", "orders", "refunds", "disputes", "payouts", "coupons", "licenses", "company", "flags", "projects"]) {
    const path = page ? `/admin/${page}` : "/admin";
    add({ area: "admin", name: page || "home", route: path, path, email: ADMIN, mobile: !page });
  }
  add({ area: "admin", name: "numbers", route: "/admin/numbers", path: "/admin/numbers", email: ADMIN, mobile: true });
  for (const [name, q] of [["portfolios", ""], ["portfolio-online", "asha-example"], ["portfolio-changed", "ravi-example"]]) {
    add({ area: "admin", name, route: "/admin/portfolios", path: `/admin/portfolios${q ? `?q=${q}` : ""}`, email: ADMIN, mobile: !q });
  }
  for (const [name, q] of [["accounts", ""], ["account-to-block", LEARNER], ["account-blocked", BLOCKED]] as const) {
    add({
      area: "admin",
      name,
      route: "/admin/accounts",
      path: `/admin/accounts${q ? `?q=${encodeURIComponent(q)}` : ""}`,
      email: ADMIN,
      mobile: q === LEARNER,
    });
  }
  add({ area: "admin", name: "person", route: "/admin/accounts", path: `/admin/accounts?q=${encodeURIComponent(LOOKED_UP)}`, email: ADMIN, mobile: true });
  add({ area: "admin", name: "person-with-orders", route: "/admin/accounts", path: `/admin/accounts?q=${encodeURIComponent(SEAT_BUYER)}`, email: ADMIN, mobile: true });
  add({ area: "admin", name: "mentors-refused", route: "/admin/mentors", path: "/admin/mentors?state=refused", email: ADMIN, mobile: true });
  add({ area: "mentor", name: "paused", route: "/mentor", path: "/mentor", email: PAUSED_MENTOR });
  add({ area: "mentor", name: "refused", route: "/mentor", path: "/mentor", email: REFUSED_MENTOR });
  add({ area: "marketing", name: "verify-revoked", route: "/verify/[code]", path: `/verify/${REVOKED_CODE}` });
  const proforma = await one(
    "proforma",
    `select id, license_id as "contractId" from proformas where cancelled_at is null limit 1`,
  );
  addDynamic(
    proforma,
    { area: "admin", name: "contract", route: "/admin/licenses/[licenseId]", email: ADMIN, mobile: true },
    (r) => `/admin/licenses/${r.contractId}`,
  );
  addDynamic(
    proforma,
    { area: "org", name: "proforma", route: "/proformas/[proformaId]", email: "registrar@nalanda.test", mobile: true },
    (r) => `/proformas/${r.id}`,
  );
  const setup = { area: "admin", route: "/two-factor/setup", path: "/two-factor/setup" } as const;
  add({ ...setup, name: "two-factor-start", email: NEW_STAFF });
  add({ ...setup, name: "two-factor-scan", email: NEW_STAFF, mobile: true, click: "Set up two-factor" });
  add({ ...setup, name: "two-factor-manage", email: ADMIN });
}

async function cookieFor(email: string) {
  const userId = await userByEmail(email);
  if (!userId) throw new Error(`no user ${email}`);
  const token = randomBytes(24).toString("base64url");
  await db.query(
    `insert into sessions (id, token, user_id, expires_at, updated_at)
     values ($1, $2, $3, now() + interval '1 day', now())`,
    [randomUUID(), token, userId],
  );
  const signature = createHmac("sha256", secret).update(token).digest("base64");
  return encodeURIComponent(`${token}.${signature}`);
}

/** The `otpauth://` address of each staff account that has set two-factor up, as its phone holds it. */
const authenticators = new Map<string, string>();

/** Sets two-factor up the first time, as a person does, and passes it in this browser. */
async function passTwoFactor(context: BrowserContext, email: string) {
  const post = async (path: string, data: object) => {
    const res = await context.request.post(`/api/auth/two-factor/${path}`, { data, headers: { origin: BASE } });
    if (!res.ok()) throw new Error(`two-factor ${path} for ${email} answered ${res.status()}`);
    return (await res.json()) as { totpURI?: string };
  };
  if (!authenticators.has(email)) {
    const { totpURI } = await post("enable", { method: "totp" });
    if (!totpURI) throw new Error(`no two-factor address for ${email}`);
    authenticators.set(email, totpURI);
  }
  await post("verify-totp", { code: totpFor(authenticators.get(email)!) });
}

const contexts = new Map<string, BrowserContext>();

async function contextFor(browser: Browser, email: string | undefined, mobile: boolean) {
  const key = `${email ?? "anon"}:${mobile}`;
  const existing = contexts.get(key);
  if (existing) return existing;
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
    timezoneId: "Asia/Kolkata",
    locale: "en-IN",
  });
  // The consent banner is fixed to the bottom and would cover content in every shot.
  await context.addCookies([{ name: "cookie_consent", value: "essential", url: BASE }]);
  if (email) {
    await context.addCookies([
      { name: "better-auth.session_token", value: await cookieFor(email), url: BASE, httpOnly: true, sameSite: "Lax" },
    ]);
    const res = await context.request.get("/api/auth/get-session");
    const body = (await res.json().catch(() => null)) as { user?: { email?: string } } | null;
    if (body?.user?.email !== email) throw new Error(`session for ${email} was not accepted (${res.status()})`);
    if (email === ADMIN) await passTwoFactor(context, email);
  }
  contexts.set(key, context);
  return context;
}

async function capture(browser: Browser, t: Target, mobile: boolean): Promise<Result> {
  const viewport = mobile ? "mobile" : "desktop";
  const result: Result = {
    ...t,
    viewport,
    file: `${viewport}--${t.area}--${t.name}.png`,
    status: null,
    finalUrl: "",
    outcome: "errored",
    h1: "",
    problems: [],
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    overflowX: 0,
    overflowing: [],
  };
  const context = await contextFor(browser, t.email, mobile);
  const page = await context.newPage();
  // tsx keeps function names by wrapping them in `__name`, which the browser does not have.
  await page.addInitScript("globalThis.__name = (fn) => fn;");
  if (t.before) await page.addInitScript(t.before);
  page.on("console", (m) => {
    if (m.type() === "error") result.consoleErrors.push(m.text().slice(0, 300));
  });
  page.on("pageerror", (e) => result.pageErrors.push(e.message.slice(0, 300)));
  page.on("response", (r) => {
    if (r.status() >= 400) result.failedRequests.push(`${r.status()} ${r.url().replace(BASE, "")}`.slice(0, 200));
  });
  page.on("requestfailed", (r) => {
    result.failedRequests.push(`${r.failure()?.errorText} ${r.url()}`.slice(0, 200));
  });
  try {
    const response = await page.goto(t.path, { waitUntil: "load", timeout: 30_000 });
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
    if (t.tab) await page.getByRole("tab", { name: t.tab }).click();
    if (t.click) {
      await page.getByRole("button", { name: t.click }).click();
      await page.getByRole("button", { name: t.click }).waitFor({ state: "detached", timeout: 10_000 });
    }
    // Scroll through once so lazy and in-view content renders before the full-page shot.
    // The site sets `scroll-behavior: smooth`, which would leave these jumps unfinished.
    await page.evaluate(async () => {
      document.documentElement.style.scrollBehavior = "auto";
      for (let y = 0; y < document.body.scrollHeight; y += 300) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 100));
      }
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(1500);
    result.status = response?.status() ?? null;
    const url = new URL(page.url());
    result.finalUrl = url.pathname + url.search;
    const info = await page.evaluate((deviceWidth) => {
      // Dashboard shells scroll an inner element, which a full-page shot would cut off.
      let hidden = 0;
      for (const el of document.querySelectorAll<HTMLElement>("main, main *, [data-slot=sidebar-inset]")) {
        const style = getComputedStyle(el);
        if (/(auto|scroll)/.test(style.overflowY) && el.clientHeight > 400) {
          hidden = Math.max(hidden, el.scrollHeight - el.clientHeight);
        }
      }
      // Outermost elements that stick out past the screen and are not inside a scroller.
      const sticksOut = (el: Element) => el.getBoundingClientRect().right > deviceWidth + 1;
      const overflowing = [...document.querySelectorAll("body *")]
        .filter((el) => {
          if (!sticksOut(el) || (el.parentElement && sticksOut(el.parentElement))) return false;
          for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
            if (getComputedStyle(p).overflowX !== "visible") return false;
          }
          return true;
        })
        .slice(0, 5)
        .map((el) => `${el.tagName} "${el.textContent?.trim().slice(0, 40)}" ${Math.round(el.getBoundingClientRect().right)}px`);
      return {
        overflowing,
        h1: document.querySelector("h1")?.textContent?.trim().slice(0, 120) ?? "",
        text: document.body.innerText.slice(0, 20_000),
        overflowX: document.documentElement.scrollWidth - deviceWidth,
        hidden,
      };
    }, mobile ? 390 : 1440);
    result.h1 = info.h1;
    result.overflowX = info.overflowX;
    result.overflowing = info.overflowing;
    for (const needle of t.notFound ? [] : [
      "Page not found",
      "This page could not be found",
      "Application error",
      "Something went wrong",
      "Internal Server Error",
      "Certificate unavailable",
    ]) {
      if (info.text.includes(needle)) result.problems.push(needle);
    }
    if (info.hidden > 0) {
      const size = page.viewportSize()!;
      await page.setViewportSize({ width: size.width, height: Math.min(size.height + info.hidden, 4500) });
      await page.waitForTimeout(300);
    }
    await page.screenshot({ path: join(OUT, result.file), fullPage: true, animations: "disabled", timeout: 30_000 });
    // Below a `loading.tsx` a missing page has been answered already, so it comes with 200.
    const failed =
      (t.notFound ? !info.text.includes("Page not found") : (result.status ?? 500) >= 400) ||
      result.problems.length > 0 ||
      result.pageErrors.length > 0;
    const moved = url.pathname !== new URL(t.path, BASE).pathname;
    result.outcome = failed ? "errored" : moved ? "redirected" : "ok";
  } catch (error) {
    result.problems.push(error instanceof Error ? error.message.split("\n")[0] : String(error));
    await page.screenshot({ path: join(OUT, result.file), timeout: 5_000 }).catch(() => {});
  } finally {
    await page.close();
  }
  console.log(`${result.outcome.padEnd(10)} ${result.status} ${viewport} ${t.path} -> ${result.finalUrl}`);
  return result;
}

/** One of each kind of email, in words like the real ones, drawn by the layout that sends them. */
const link = (path: string) => `${BASE}${path}`;
const EMAILS: Array<[string, EmailContent]> = [
  [
    "code",
    {
      text: "Hi Asha,\n\nSomeone used this email address to create an elluminar account.\n\nIf it was you, type this code on the page where you signed up: 123456\n\nIf it was not you, ignore this email and do not share the code.",
      why: "You got this email because this address was used to create an elluminar account.",
    },
  ],
  [
    "password",
    {
      text: `Hi Asha,\n\nReset your password: ${link("/reset-password?token=example-token-that-is-long-enough-to-wrap")}\n\nIf you didn't request this, ignore this email.`,
      why: "You got this email because someone asked to reset the password of the account with this address.",
      action: { label: "Reset your password", url: link("/reset-password") },
    },
  ],
  [
    "invitation",
    {
      text: `Ravi Kumar invited you to join Demo College.\n\nAccept: ${link("/accept-invitation/example")}`,
      why: "You got this email because Ravi Kumar entered this address in an invitation.",
      action: { label: "Accept the invitation", url: link("/accept-invitation/example") },
    },
  ],
  [
    "receipt",
    {
      text: `Hi Asha,\n\nThanks for your purchase! You're in.\n\n• Example course — ₹1,000\n\nTotal: ₹1,000\n\nStart here: ${link("/learn")}`,
      why: "You got this email because you placed an order on elluminar.",
      action: { label: "Start learning", url: link("/learn") },
    },
  ],
  [
    "reminder",
    {
      text: `Your live class “Indexes” (Databases) starts at 12 May 2027, 6:00 pm IST.\n\nJoin from your dashboard: ${link("/learn")}`,
      why: "You got this email because you are enrolled in this class.",
      stopUrl: link("/unsubscribe/example"),
      action: { label: "Open your dashboard", url: link("/learn") },
    },
  ],
  [
    "refund-refused",
    {
      text: `We looked at your request for a refund of “Example course” and refused it. You keep what you bought.\n\nYour orders: ${link("/learn/orders")}\n\nWhy: You had finished more than 30% of the course when you asked, and the refund rules end there.\n\nIf you don't agree, send us a complaint: ${link("/complaints")}. We answer it within one month.`,
      why: "You got this email because we decided about a refund of yours.",
      action: { label: "See your orders", url: link("/learn/orders") },
    },
  ],
  [
    "studio-refused",
    {
      text: `Example Studio was not approved.\n\nSee where it stands: ${link("/onboarding")}\n\nWhy: We could not tell from the page who teaches.\n\nIf you want us to look at it again, write to us through the contact page.`,
      why: "You got this email because you are an owner of this organisation.",
      action: { label: "See where it stands", url: link("/onboarding") },
    },
  ],
  [
    "mentor-approved",
    {
      text: `You are approved as a mentor on elluminar. Projects to review come to your mentor desk.\n\nSee where it stands: ${link("/mentor")}`,
      why: "You got this email because you applied to be a mentor.",
      action: { label: "See where it stands", url: link("/mentor") },
    },
  ],
  [
    "class-changed",
    {
      text: `Now 12 May 2027, 6:00 pm IST, not 12 May 2027, 4:00 pm IST. If you added it to your calendar, add it again.\n\nOpen the page: ${link("/learn")}`,
      why: "You got this email because you take part in this class or call.",
      stopUrl: link("/unsubscribe/example"),
      action: { label: "Open the page", url: link("/learn") },
    },
  ],
  [
    "course-news",
    {
      text: `This came in for “Example course” in the last day and still waits:\n\nQuestions without an answer: 2\n${link("/learn/courses/example/discussions")}\n\nHomework to grade: 5\n${link("/studio/example/grading")}`,
      why: "You got this email because you teach this course and asked for one email a day about it.",
      stopUrl: link("/unsubscribe/example"),
      action: { label: "Open", url: link("/learn/courses/example/discussions") },
    },
  ],
  [
    "staff-waiting",
    {
      text: `Refund requests: 2, new: 1, the oldest from 10 May 2027\nComplaints: 1, the oldest from 11 May 2027, next deadline 13 May 2027\nProjects without a first mentor: 1, new: 1, the oldest from 12 May 2027\n\nOpen the dashboard: ${link("/admin")}`,
      why: "You got this email because you are on the elluminar staff.",
      action: { label: "Open the dashboard", url: link("/admin") },
    },
  ],
  [
    "daily-summary",
    {
      ...summaryContent(
        [
          { subject: "The result of your project: Example project", text: link("/learn/projects/example") },
          { subject: "Due on 12 May 2027: Another example", text: link("/learn/projects/another") },
          { subject: "New message: Example project", text: link("/learn/messages/example") },
        ],
        BASE,
      ),
      why: "You got this email because you chose one email a day for everything that can wait.",
      stopUrl: link("/unsubscribe/example"),
    },
  ],
  [
    "notify-me-question",
    {
      text: `Someone typed this address on elluminar and asked us to write to it once, when “Example course” opens.\n\nIf that was you, say yes on the page below. If it was not you, do nothing: you get no message, and we delete the address after 3 days.\n\nOpen this page to answer: ${link("/notify-me/example")}`,
      why: "You got this email because this address was typed on elluminar.",
      stopUrl: link("/notify-me/stop/example"),
      action: { label: "Answer", url: link("/notify-me/example") },
    },
  ],
  [
    "notify-me",
    {
      text: `You asked us to tell you when a seat is free in “Example course”, May cohort. There is one now.\n\nThe seat is not held for you. We tell 10 people a day, in the order in which they asked, and the first to take it gets it.\n\nSee the page: ${link("/courses/example/example")}\n\nThis is the only message about it. We now delete your entry.`,
      why: "You got this email because you asked for this one message.",
      stopUrl: link("/notify-me/stop/example"),
      action: { label: "See the page", url: link("/courses/example/example") },
    },
  ],
  [
    "review-request",
    {
      text: `You finished “Example course” a week ago. Would you tell others what it was like? Good or bad, both help them decide.\n\nWrite a review: ${link("/learn/reviews/example")}\n\nWe ask only this once. You get nothing for a review, and nothing changes for you if you don't write one.`,
      why: "You got this email because you finished this course or project.",
      stopUrl: link("/unsubscribe/example"),
      action: { label: "Write a review", url: link("/learn/reviews/example") },
    },
  ],
  [
    "certificate-taken-back",
    {
      text: `Hi Asha,\n\nWe have taken back your certificate for “Example project”.\n\nThe reason: The work, or a large part of it, was copied from somebody else. Step 2 is the same as a public repository.\n\nAnybody who checks its code now reads that it is revoked, and since when, but not why. It is no longer on your portfolio page. Your access to the course or project is not touched by this.\n\nIf you don't agree, write to us on the complaints page and tell us why. Somebody reads what you write and answers you, and we give the certificate back if we were wrong.`,
      why: "You got this email because it is about the elluminar account with this address.",
      action: { label: "Write to us", url: link("/complaints") },
    },
  ],
  [
    "cohort-moved",
    {
      text: `The start of “Example course, May cohort” was moved.\n\nThe start is now 12 May 2027, not 3 May 2027. The times of the classes are under Live classes; you are told when one of them changes.\n\nIf the new date doesn't suit you, you can ask for a full refund on your Orders page until 11 May 2027, 11:59 pm IST, as long as you have completed no more than 30% of the lessons.\n\nYour orders: ${link("/learn/orders")}`,
      why: "You got this email because you have a seat in this cohort.",
      action: { label: "Open your dashboard", url: link("/learn/orders") },
    },
  ],
  [
    "cohort-cancelled",
    {
      text: `“Example course, May cohort” was cancelled.\n\nThis cohort won't take place, and its planned classes are called off.\n\nThe reason: Invented reason. The instructor is ill for some weeks.\n\nYou get back everything you paid for your seat. You don't have to ask: the refund is prepared, and a person on our team confirms it. Your access to the lessons ends when the refund is sent. If you finish the course before that, we send nothing by itself, because a refund also ends your certificate. You can then choose.\n\nYour orders: ${link("/learn/orders")}`,
      why: "You got this email because you had a seat in this cohort.",
      action: { label: "Open your dashboard", url: link("/learn/orders") },
    },
  ],
  [
    "cohort-cancelled-finished",
    {
      text: `“Example course, May cohort” was cancelled.\n\nThis cohort won't take place, and its planned classes are called off.\n\nThe reason: Invented reason. The last classes can't be held.\n\nYou have finished the course, so you keep it and your certificate and don't have to do anything. If you would rather have your money back, ask for a refund on your Orders page: you get back everything you paid. Your access and your certificate then end, and the public page of the certificate says that the purchase was refunded.\n\nYour orders: ${link("/learn/orders")}`,
      why: "You got this email because you had a seat in this cohort.",
      action: { label: "Open your dashboard", url: link("/learn/orders") },
    },
  ],
  [
    // It found no place in the share of three days, so it goes out on the fourth.
    "refund-of-an-earlier-day",
    {
      text: `Your refund of ₹1,000.00 for “Example course” was sent on 9 May 2027. It takes 5 to 7 business days from then.\n\nYour orders and credit notes: ${link("/learn/orders")}`,
      why: "You got this email because we refunded a payment of yours.",
      action: { label: "See your orders", url: link("/learn/orders") },
    },
  ],
  [
    "data-copy-link",
    {
      text: `Hi Ravi Example,\n\nYou asked for a copy of your data and can't sign in, so you get it with this link. We have checked that it was you who asked.\n\nThe link works once and until 14 May 2027, 3:30 pm IST: ${link("/data-copy/01a2b91b-4166-71cd-8fca-9f01a80bd70f.1810202400000.example-signature-as-long-as-a-real-one-is-0")}\n\nWhoever has the link can get the file, so don't forward this email. The file has everything we hold about you. Keep it in a safe place.\n\nIf you didn't ask for this, don't use the link, and write to us on the complaints page.`,
      why: "You got this email because of a request about the elluminar account with this address.",
      action: { label: "Download my data", url: link("/data-copy/example") },
    },
  ],
  [
    "refund-by-us",
    {
      text: `Your refund of ₹1,000.00 for “Example course” was sent on 12 May 2027. It takes 5 to 7 business days from then.\n\nWe started this refund ourselves. The reason: The videos of this course did not play for you for a week, and you told us so. An invented example.\n\nYour orders and credit notes: ${link("/learn/orders")}`,
      why: "You got this email because we refunded a payment of yours.",
      action: { label: "See your orders", url: link("/learn/orders") },
    },
  ],
  [
    "proforma",
    {
      text: `Hello,\n\nThis is our request for payment for your contract with us.\n\nProforma invoice: PRO-2627-999999\nFor: Access to courses for 40 students\nAmount: ₹10,000\nPlease pay by: 12 May 2027\n\nOpen, print or save it as a PDF: ${link("/proformas/example")}`,
      why: "You got this email because you are the billing contact of Demo College.",
      action: { label: "Open the proforma", url: link("/proformas/example") },
    },
  ],
];

async function captureEmails(browser: Browser): Promise<Result[]> {
  const results: Result[] = [];
  for (const [viewport, scheme] of [["desktop", "light"], ["desktop", "dark"], ["mobile", "light"]] as const) {
    const context = await browser.newContext({
      viewport: viewport === "mobile" ? { width: 390, height: 844 } : { width: 800, height: 700 },
      colorScheme: scheme,
    });
    const page = await context.newPage();
    for (const [name, content] of EMAILS) {
      const shot = `email-${name}${scheme === "dark" ? "-dark" : ""}`;
      const file = `${viewport}--marketing--${shot}.png`;
      await page.setContent(renderEmail(name, content, BASE).html);
      const width = page.viewportSize()!.width;
      const overflowX = await page.evaluate((w) => document.documentElement.scrollWidth - w, width);
      await page.screenshot({ path: join(OUT, file), fullPage: true });
      results.push({
        area: "marketing",
        name: shot,
        route: "email",
        path: "email",
        viewport,
        file,
        status: 200,
        finalUrl: "",
        outcome: "ok",
        h1: "",
        problems: [],
        consoleErrors: [],
        pageErrors: [],
        failedRequests: [],
        overflowX,
        overflowing: [],
      });
    }
    await context.close();
  }
  return results;
}

function pageRoutes(dir = "src/app", prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      const segment = entry.name.startsWith("(") ? "" : `/${entry.name}`;
      return pageRoutes(join(dir, entry.name), prefix + segment);
    }
    return entry.name === "page.tsx" ? [prefix || "/"] : [];
  });
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  await db.connect();
  await prepareData();
  await prepareReviews();
  await prepareAnswers();
  await prepareInterests();
  await prepareCohortEnds();
  await preparePortfolio();
  await prepareBlockedAccount();
  await prepareNumbers();
  await prepareStudent();
  await prepareStaffTools();
  await buildTargets(await prepareBlockedPeople());

  const browser = await chromium.launch();
  const results: Result[] = [];
  for (const mobile of [false, true]) {
    for (const t of targets.filter((x) => !mobile || x.mobile)) {
      try {
        results.push(await capture(browser, t, mobile));
      } catch (error) {
        skipped.push(`${t.path} (${mobile ? "mobile" : "desktop"}): ${String(error).split("\n")[0]}`);
      }
    }
  }
  results.push(...(await captureEmails(browser)));
  await browser.close();
  await db.end();

  const covered = new Set(targets.map((t) => t.route));
  const uncovered = pageRoutes().filter((r) => !covered.has(r));
  writeFileSync(join(OUT, "results.json"), JSON.stringify({ results, skipped, uncovered }, null, 2));
  console.log(`captured ${results.length}; skipped ${skipped.length}; uncovered ${uncovered.join(", ") || "none"}`);
  for (const s of skipped) console.log(`SKIPPED ${s}`);
  if (results.length === 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
