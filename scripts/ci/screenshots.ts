/**
 * CI-only: screenshots every page of a running app backed by a throwaway,
 * demo-seeded local database. Run by `.github/workflows/screenshots.yml`.
 *
 * Signed-in pages use real session rows with a signed better-auth cookie, so
 * each role sees its own view. It refuses any database that is not local.
 */
import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { chromium, type Browser, type BrowserContext } from "@playwright/test";
import { Client } from "pg";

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
  (await one(email, `select id from "user" where email = $1`, [email]))?.id;

type Target = {
  area: "marketing" | "learner" | "studio" | "org" | "mentor" | "admin";
  name: string;
  route: string;
  path: string;
  email?: string;
  mobile?: boolean;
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

async function prepareData() {
  // Throwaway rows the demo seed does not create.
  await db.query(
    `insert into "user" (id, name, email, "emailVerified", role, "onboardedAt", "createdAt", "updatedAt")
     values ('shot_admin', 'Platform Admin', 'admin@demo.test', true, 'admin', now(), now(), now())
     on conflict (email) do update set role = 'admin'`,
  );
  await db.query(
    `insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
     values ('shot_newcomer', 'New Person', 'newcomer@demo.test', true, now(), now())
     on conflict (email) do nothing`,
  );
  await db.query(
    `insert into "invitation" (id, "organizationId", email, role, status, "expiresAt", "createdAt", "inviterId")
     select 'shot_invite', o.id, 'newcomer@demo.test', 'member', 'pending', now() + interval '3 days', now(), u.id
     from "organization" o, "user" u where o.slug = 'acme' and u.email = 'priya@acme.test'
     on conflict (id) do nothing`,
  );
}

async function buildTargets() {
  const LEARNER = "ananya@learner.test";

  // ── Public ─────────────────────────────────────────────────────────
  const pub = (name: string, route: string, path = route, mobile = false) =>
    add({ area: "marketing", name, route, path, mobile });
  pub("home", "/", "/", true);
  pub("courses", "/courses", "/courses", true);
  pub("projects", "/projects", "/projects", true);
  pub("pricing", "/pricing", "/pricing", true);
  pub("cart-signed-out", "/cart");
  pub("contact", "/contact");
  pub("privacy", "/privacy");
  pub("terms", "/terms");
  pub("refund-policy", "/refund-policy");
  pub("verify", "/verify");
  pub("sign-in", "/sign-in", "/sign-in", true);
  pub("sign-up", "/sign-up");
  pub("forgot-password", "/forgot-password");
  pub("reset-password", "/reset-password", "/reset-password?token=invalid-token");
  pub("two-factor", "/two-factor");
  pub("verify-email", "/verify-email");

  addDynamic(
    await one(
      "public course",
      `select t.slug as tenant, c.slug from "Course" c join "Tenant" t on t.id = c."tenantId"
       where c.status = 'PUBLISHED' and t.slug = 'codecraft'
       order by c."enrollmentCount" desc limit 1`,
    ),
    { area: "marketing", name: "course-detail", route: "/courses/[tenantSlug]/[courseSlug]", mobile: true },
    (r) => `/courses/${r.tenant}/${r.slug}`,
  );
  addDynamic(
    await one(
      "public project",
      `select t.slug as tenant, p.slug from "Project" p join "Tenant" t on t.id = p."tenantId"
       where p.status = 'PUBLISHED' order by p."purchaseCount" desc limit 1`,
    ),
    { area: "marketing", name: "project-detail", route: "/projects/[tenantSlug]/[projectSlug]" },
    (r) => `/projects/${r.tenant}/${r.slug}`,
  );
  add({ area: "marketing", name: "storefront", route: "/c/[tenantSlug]", path: "/c/codecraft", mobile: true });
  const credential = await one(
    "credential",
    `select "verificationCode" as code from "Credential" where "revokedAt" is null order by "issuedAt" desc limit 1`,
  );
  addDynamic(credential, { area: "marketing", name: "verify-code", route: "/verify/[code]" }, (r) => `/verify/${r.code}`);
  addDynamic(
    credential,
    { area: "marketing", name: "certificate", route: "/verify/[code]/certificate" },
    (r) => `/verify/${r.code}/certificate`,
  );
  addDynamic(
    await one("portfolio", `select slug from "PortfolioProfile" where visibility <> 'PRIVATE' limit 1`),
    { area: "marketing", name: "portfolio", route: "/p/[slug]" },
    (r) => `/p/${r.slug}`,
  );
  add({
    area: "marketing",
    name: "accept-invitation",
    route: "/accept-invitation/[id]",
    path: "/accept-invitation/shot_invite",
    email: "newcomer@demo.test",
  });
  add({ area: "marketing", name: "onboarding", route: "/onboarding", path: "/onboarding", email: "newcomer@demo.test" });

  // ── Learner ────────────────────────────────────────────────────────
  const learn = (name: string, route: string, email = LEARNER, mobile = false) =>
    add({ area: "learner", name, route, path: route, email, mobile });
  learn("home", "/learn", LEARNER, true);
  learn("projects", "/learn/projects");
  learn("programs", "/learn/programs", "aditi@nalanda.test");
  learn("orders", "/learn/orders");
  learn("notifications", "/learn/notifications");
  learn("community", "/learn/community");
  learn("org", "/learn/org", "arjun@acme.test");
  learn("billing", "/billing");
  add({ area: "learner", name: "cart", route: "/cart", path: "/cart", email: LEARNER });

  const prefer = `(u.email = '${LEARNER}') desc, u.email`;
  addDynamic(
    await one(
      "learner course",
      `select u.email, e."courseId" from "Enrollment" e join "user" u on u.id = e."userId"
       where u.email like '%@learner.test' and e.status in ('ACTIVE', 'COMPLETED')
       order by ${prefer}, e."progressPct" desc limit 1`,
    ),
    { area: "learner", name: "course-player", route: "/learn/courses/[courseId]", mobile: true },
    (r) => `/learn/courses/${r.courseId}`,
  );
  addDynamic(
    await one(
      "learner quiz",
      `select u.email, e."courseId", l.id as "lessonId" from "Enrollment" e
       join "user" u on u.id = e."userId"
       join "Lesson" l on l."courseId" = e."courseId" and l.type = 'QUIZ'
       join "Quiz" q on q."lessonId" = l.id
       where u.email like '%@learner.test' and e.status in ('ACTIVE', 'COMPLETED')
       order by ${prefer} limit 1`,
    ),
    { area: "learner", name: "quiz", route: "/learn/courses/[courseId]/quiz/[lessonId]" },
    (r) => `/learn/courses/${r.courseId}/quiz/${r.lessonId}`,
  );
  const thread = await one(
    "learner thread",
    `select u.email, d."courseId", d.id from "DiscussionThread" d
     join "Enrollment" e on e."courseId" = d."courseId" and e.status in ('ACTIVE', 'COMPLETED')
     join "user" u on u.id = e."userId"
     where d.status <> 'REMOVED' and u.email like '%@learner.test'
     order by ${prefer}, d."replyCount" desc limit 1`,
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
      `select u.email, p.id from "ProgramEnrollment" p join "user" u on u.id = p."userId"
       order by (u.email = 'aditi@nalanda.test') desc, u.email limit 1`,
    ),
    { area: "learner", name: "program-detail", route: "/learn/programs/[programEnrollmentId]" },
    (r) => `/learn/programs/${r.id}`,
  );
  addDynamic(
    await one(
      "project instance",
      `select u.email, i.id from "ProjectInstance" i join "user" u on u.id = i."userId"
       where u.email like '%@learner.test'
         and exists (select 1 from "MilestoneSubmission" m where m."projectInstanceId" = i.id)
       order by ${prefer} limit 1`,
    ),
    { area: "learner", name: "project-detail", route: "/learn/projects/[instanceId]" },
    (r) => `/learn/projects/${r.id}`,
  );

  // ── Studio ─────────────────────────────────────────────────────────
  const CREATOR = "gaurav@codecraft.test";
  const studio = (name: string, suffix: string, mobile = false) =>
    add({
      area: "studio",
      name,
      route: `/studio/[tenantSlug]${suffix}`,
      path: `/studio/codecraft${suffix}`,
      email: CREATOR,
      mobile,
    });
  add({ area: "studio", name: "index", route: "/studio", path: "/studio", email: CREATOR });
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
  add({ area: "studio", name: "home-demo-academy", route: "/studio/[tenantSlug]", path: "/studio/demo-academy", email: "creator@demo.test" });

  const studioCourse = await one(
    "studio course",
    `select c.id from "Course" c join "Tenant" t on t.id = c."tenantId"
     where t.slug = 'codecraft' and c.status = 'PUBLISHED'
     order by (select count(*) from "Lesson" l where l."courseId" = c.id and l.type in ('QUIZ','ASSIGNMENT')) desc limit 1`,
  );
  addDynamic(
    studioCourse,
    { area: "studio", name: "course-editor", route: "/studio/[tenantSlug]/courses/[courseId]", email: CREATOR },
    (r) => `/studio/codecraft/courses/${r.id}`,
  );
  for (const [kind, table] of [["quiz", "Quiz"], ["assignment", "Assignment"]]) {
    addDynamic(
      await one(
        `studio ${kind}`,
        `select l."courseId", l.id as "lessonId" from "Lesson" l
         join "${table}" x on x."lessonId" = l.id
         join "Course" c on c.id = l."courseId" join "Tenant" t on t.id = c."tenantId"
         where t.slug = 'codecraft' limit 1`,
      ),
      { area: "studio", name: `${kind}-editor`, route: `/studio/[tenantSlug]/courses/[courseId]/${kind}/[lessonId]`, email: CREATOR },
      (r) => `/studio/codecraft/courses/${r.courseId}/${kind}/${r.lessonId}`,
    );
  }
  addDynamic(
    await one(
      "studio project",
      `select p.id from "Project" p join "Tenant" t on t.id = p."tenantId" where t.slug = 'codecraft' limit 1`,
    ),
    { area: "studio", name: "project-editor", route: "/studio/[tenantSlug]/projects/[projectId]", email: CREATOR },
    (r) => `/studio/codecraft/projects/${r.id}`,
  );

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
        `select l.id from "OrgLicense" l join "Tenant" t on t.id = l."tenantId" where t.slug = $1
         order by (select count(*) from "LicenseSeat" s where s."licenseId" = l.id) desc limit 1`,
        [slug],
      ),
      { area: "org", name: `${slug}-license-detail`, route: "/org/[tenantSlug]/licenses/[licenseId]", email },
      (r) => `/org/${slug}/licenses/${r.id}`,
    );
    addDynamic(
      await one(
        `${slug} program`,
        `select p.id from "Program" p join "Tenant" t on t.id = p."ownerTenantId" where t.slug = $1 limit 1`,
        [slug],
      ),
      { area: "org", name: `${slug}-program-detail`, route: "/org/[tenantSlug]/programs/[programId]", email },
      (r) => `/org/${slug}/programs/${r.id}`,
    );
  }

  // ── Mentor ─────────────────────────────────────────────────────────
  const mentor = await one(
    "mentor instance",
    `select u.email, a."projectInstanceId" as id from "MentorAssignment" a
     join "MentorProfile" m on m.id = a."mentorProfileId" and m.status = 'ACTIVE'
     join "user" u on u.id = m."userId"
     where a."unassignedAt" is null
     order by (select count(*) from "MentorAssignment" x where x."mentorProfileId" = m.id) desc,
       (select count(*) from "MilestoneSubmission" s where s."projectInstanceId" = a."projectInstanceId") desc
     limit 1`,
  );
  addDynamic(mentor, { area: "mentor", name: "queue", route: "/mentor", mobile: true }, () => "/mentor");
  addDynamic(
    mentor,
    { area: "mentor", name: "instance", route: "/mentor/instances/[instanceId]" },
    (r) => `/mentor/instances/${r.id}`,
  );

  // ── Admin ──────────────────────────────────────────────────────────
  for (const page of ["", "tenants", "mentors", "moderation", "orders", "refunds", "payouts", "coupons", "licenses", "sso", "flags", "projects"]) {
    const path = page ? `/admin/${page}` : "/admin";
    add({ area: "admin", name: page || "home", route: path, path, email: "admin@demo.test", mobile: !page });
  }
}

async function cookieFor(email: string) {
  const userId = await userByEmail(email);
  if (!userId) throw new Error(`no user ${email}`);
  const token = randomBytes(24).toString("base64url");
  await db.query(
    `insert into "session" (id, token, "userId", "expiresAt", "createdAt", "updatedAt")
     values ($1, $2, $3, now() + interval '1 day', now(), now())`,
    [`shot_${token}`, token, userId],
  );
  const signature = createHmac("sha256", secret).update(token).digest("base64");
  return encodeURIComponent(`${token}.${signature}`);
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
    for (const needle of [
      "This page could not be found",
      "Application error",
      "Something went wrong",
      "Internal Server Error",
      "Portfolio not found",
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
    const failed = (result.status ?? 500) >= 400 || result.problems.length > 0 || result.pageErrors.length > 0;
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
  await buildTargets();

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
