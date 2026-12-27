import { NextRequest } from "next/server";
import { expect, vi } from "vitest";

import { applyAsMentor, assignMentorToRun, vetMentor } from "@/actions/mentor";
import {
  finalizeProjectRun,
  reviewStepSubmission,
  submitStep,
} from "@/actions/project-work";
import { GET as maintenanceJob } from "@/app/api/cron/maintenance/route";
import { GET as sweepJob } from "@/app/api/cron/sweep/route";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { istDay, istDayStart } from "@/lib/ist";
import { newProduct } from "@/lib/new-product";

import {
  createTenant,
  createUser,
  createVersion,
  platformShop,
  scoreAll,
  workShown,
  TEST_FEES,
  type TestUser,
} from "./fixtures";
import { actAs } from "./session";

/**
 * Tools of the two rehearsals (`college-journey.test.ts`, `individual-journey.test.ts`): a clock that is
 * moved from day to day, the daily jobs, people who sign up, and the check of the books. After the
 * set-up a rehearsal changes data only through server actions, route handlers and jobs; what these
 * helpers read from the database is what a page shows or what is compared at the end.
 *
 * A test file sets `CRON_SECRET` before its imports, because the environment is read once.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const JOURNEY_CRON_SECRET = "rehearsal-cron-secret";
/** A rehearsal lives through weeks, with a password to hash for everybody who signs up. */
export const JOURNEY_TIMEOUT_MS = 180_000;

// ── The clock ─────────────────────────────────────────────────────

let dayZero = 0;
/** The last day whose jobs have run. */
let livedThrough = 0;

/** A moment of the rehearsal, in Indian time. Its first day is 1, tomorrow. */
export const dayAt = (day: number, hour = 10, minute = 0) =>
  new Date(istDayStart(dayZero + day, hour).getTime() + minute * MINUTE);

/** Starts the clock at ten in the morning of day 1. Only `Date` is replaced: the database driver keeps its timers. */
export function startJourney() {
  dayZero = istDay(new Date());
  livedThrough = 1;
  // The breached-password service: no password is listed.
  vi.stubGlobal("fetch", async () => new Response(""));
  vi.useFakeTimers({ toFake: ["Date"], now: dayAt(1) });
}

export function endJourney() {
  vi.useRealTimers();
  vi.unstubAllGlobals();
}

function moveClockTo(at: Date) {
  if (at.getTime() < Date.now()) throw new Error(`the clock only moves forward: ${at.toISOString()}`);
  vi.setSystemTime(at);
}

async function runJob(name: string, job: (request: NextRequest) => Promise<Response>) {
  const response = await job(
    new NextRequest(`http://localhost:3000/api/cron/${name}`, {
      headers: { authorization: `Bearer ${JOURNEY_CRON_SECRET}` },
    }),
  );
  const day = istDay(new Date()) - dayZero;
  expect({ name, day, status: response.status, body: await response.json() }).toMatchObject({
    status: 200,
    // Names the step, if one fails. The clock stands still, so none can run out of time.
    body: { ok: true, failedSteps: [], cutShort: [] },
  });
}

/** Lets the days pass until then, with the daily job at 5:30 and one sweep at ten each morning, as production has. */
export async function liveUntil(day: number, hour = 12, minute = 0) {
  while (livedThrough < day) {
    livedThrough += 1;
    moveClockTo(dayAt(livedThrough, 5, 30));
    await runJob("maintenance", maintenanceJob);
    moveClockTo(dayAt(livedThrough, 10));
    await runJob("sweep", sweepJob);
  }
  moveClockTo(dayAt(day, hour, minute));
}

/** Waits, in real time, for work that a request left running behind it (`after`). */
export async function eventually(what: string, done: () => Promise<boolean> | boolean) {
  for (let tries = 0; tries < 400; tries += 1) {
    if (await done()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`never happened: ${what}`);
}

// ── People ────────────────────────────────────────────────────────

type ActionResult<T> = { data?: T; serverError?: string; validationErrors?: unknown } | undefined;

/** A second passes between two clicks, so nothing that is ordered by time ever happens at once. */
function click(who: TestUser) {
  vi.setSystemTime(Date.now() + 1000);
  actAs(who);
}

/** `who` does something that must work. */
export async function does<T>(
  who: TestUser,
  what: string,
  action: () => Promise<ActionResult<T>>,
): Promise<T> {
  click(who);
  const result = await action();
  const { serverError, validationErrors } = result ?? {};
  expect({ what, serverError, validationErrors }).toEqual({
    what,
    serverError: undefined,
    validationErrors: undefined,
  });
  return result!.data as T;
}

/** `who` tries something that must be refused. Returns the words they read. */
export async function isRefused<T>(
  who: TestUser,
  what: string,
  action: () => Promise<ActionResult<T>>,
): Promise<string> {
  click(who);
  const result = await action();
  expect(result?.serverError, `${what} should be refused`).toBeTypeOf("string");
  return result!.serverError!;
}

/** Platform staff with two-factor. The pass outlasts the rehearsal: they give a code again whenever they are asked. */
export async function hireStaff(): Promise<TestUser> {
  const staff = await createUser({ role: "ADMIN" });
  await db.verification.updateMany({
    where: { identifier: `two-factor-passed:sess_${staff.id}` },
    data: { expiresAt: new Date(Date.now() + 365 * DAY) },
  });
  return staff;
}

export const mailTo = (email: string) =>
  vi
    .mocked(sendEmail)
    .mock.calls.map(([message]) => message)
    .filter((message) => message.to === email);

/** The accept link's token in the newest invitation or reminder to this address. */
export function invitationToken(email: string): string {
  const links = mailTo(email).flatMap(({ text }) => /\/accept-invitation\/(\S+)/.exec(text ?? "")?.[1] ?? []);
  expect(links, `an invitation to ${email}`).not.toHaveLength(0);
  return links.at(-1)!;
}

let visitors = 0;

/** Calls the real sign-up endpoints, each person from an address of their own. */
async function callAuth(path: string, body: object, ip: string) {
  const { auth } = await vi.importActual<typeof import("@/lib/auth")>("@/lib/auth");
  return auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "x-forwarded-for": ip,
      },
      body: JSON.stringify(body),
    }),
  );
}

/** Someone opens an account: name, password, 18 or older, the terms, and the code from the email. */
export async function signUp(
  name: string,
  email: string,
  answers: { isAdult: boolean; acceptTerms: boolean } = { isAdult: true, acceptTerms: true },
): Promise<{ status: number; user: TestUser | null }> {
  visitors += 1;
  vi.setSystemTime(Date.now() + MINUTE);
  const ip = `198.51.100.${visitors}`;
  const account = { email, password: "a long rehearsal password", ...answers };
  const created = await callAuth("/sign-up/email", { name, ...account }, ip);
  if (created.status !== 200) return { status: created.status, user: null };
  const code = /\b\d{6}\b/.exec(mailTo(email).at(-1)?.text ?? "")?.[0];
  const confirmed = await callAuth("/email-otp/verify-email", { ...account, otp: code }, ip);
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  return { status: confirmed.status, user: { id: user.id, email, name: user.name, role: user.role } };
}

/** `signUp` that must work. */
export async function join(name: string, email: string): Promise<TestUser> {
  const { status, user } = await signUp(name, email);
  expect({ email, status }).toEqual({ email, status: 200 });
  return user!;
}

export type Mentor = { user: TestUser; profileId: string };

/** Someone applies as a mentor, and staff approve them. */
export async function hireMentor(staff: TestUser, name: string, email: string): Promise<Mentor> {
  const user = await join(name, email);
  await does(user, "apply as a mentor", () =>
    applyAsMentor({
      headline: "Backend engineer of ten years",
      bio: "Builds and runs services for a living, and likes to read other people's code.",
      expertiseTags: ["typescript"],
      level: "ASSOCIATE",
    }),
  );
  const { id } = await db.mentorProfile.findUniqueOrThrow({ where: { userId: user.id } });
  await does(staff, "approve a mentor", () => vetMentor({ mentorProfileId: id, decision: "ACTIVE" }));
  return { user, profileId: id };
}

// ── What is sold ──────────────────────────────────────────────────

export const COURSE_TITLE = "Databases in Practice";
export const FREE_COURSE_TITLE = "Git in an Afternoon";
export const PROJECT_TITLE = "Rate Limited Service";

/**
 * Set-up: a studio whose courses and project are on sale. How an author makes and publishes them is
 * covered by `tenancy.test.ts` and `project-steps.test.ts`.
 */
export async function openShop({
  ofThePlatform = false,
  tier = "SPRINT",
}: { ofThePlatform?: boolean; tier?: "SPRINT" | "CAPSTONE" } = {}) {
  const organizationId = ofThePlatform ? (await platformShop()).id : (await createTenant()).tenant.id;
  const course = async (title: string, slug: string, amountMinor: bigint) => {
    const { id } = await db.product.create({
      data: newProduct({
        type: "COURSE",
        organizationId,
        title,
        slug,
        status: "PUBLISHED",
        course: { create: {} },
      }),
    });
    const section = await db.courseSection.create({
      data: { organizationId, courseId: id, title: "Start here", position: 0 },
    });
    const lessons = [];
    for (const [position, lesson] of ["The idea", "The practice"].entries()) {
      lessons.push(
        await db.lesson.create({
          data: { organizationId, courseId: id, sectionId: section.id, type: "ARTICLE", title: lesson, position },
        }),
      );
    }
    await db.price.create({
      data: { productType: "COURSE", productId: id, currency: "INR", amountMinor },
    });
    return { id, lessonIds: lessons.map((l) => l.id) };
  };
  const rubric = await db.rubric.create({
    data: {
      name: "Service rubric",
      criteria: {
        create: [
          { name: "Works", weightBps: 6000, position: 0 },
          { name: "Reads well", weightBps: 4000, position: 1 },
        ],
      },
    },
  });
  const project = await db.product.create({
    data: newProduct({
      type: "PROJECT",
      organizationId,
      title: PROJECT_TITLE,
      slug: "rate-limited-service",
      summary: "A small service that stays up under load",
      project: {
        create: {
          tier,
          defenseRequired: tier !== "SPRINT",
          durationWeeksMin: 1,
          durationWeeksMax: 2,
          mentorMinutesBudget: 120,
        },
      },
    }),
  });
  await db.price.create({
    data: { productType: "PROJECT", productId: project.id, amountMinor: 118_000n },
  });
  const { steps } = await createVersion({ id: project.id, organizationId }, {
    rubricId: rubric.id,
    brief: "Build a small service that one noisy client cannot slow down for the others.",
    steps: [
      { title: "The service", isReviewCheckpoint: true },
      { title: "The write-up", isReviewCheckpoint: false },
    ],
  });
  return {
    course: await course(COURSE_TITLE, "databases-in-practice", 118_000n),
    freeCourse: await course(FREE_COURSE_TITLE, "git-in-an-afternoon", 0n),
    projectId: project.id,
    /** The step a mentor reviews, and the one that the student checks alone. */
    reviewedStepId: steps[0]!.id,
    selfCheckStepId: steps[1]!.id,
  };
}
export type Shop = Awaited<ReturnType<typeof openShop>>;

// ── A project ─────────────────────────────────────────────────────

export const MEETING_LINK = "https://meet.google.com/abc-defg-hij";

export const assignMentor = (
  staff: TestUser,
  runId: string,
  mentor: Mentor,
  kickoffAt: Date,
  joinUrl?: string,
) =>
  does(staff, "assign a mentor", () =>
    assignMentorToRun({
      projectRunId: runId,
      mentorProfileId: mentor.profileId,
      kickoffAt,
      joinUrl,
    }),
  );

export const handIn = (student: TestUser, runId: string, projectStepId: string) =>
  does(student, "hand in a step", () =>
    submitStep({
      projectRunId: runId,
      projectStepId,
      notes: "What I built, and how to run it.",
      repoUrl: "https://github.com/example/service",
    }),
  );

export async function review(
  mentor: Mentor,
  runId: string,
  decision: "APPROVED" | "CHANGES_REQUESTED",
) {
  const waiting = await db.projectReview.findFirstOrThrow({
    where: { projectRunId: runId, status: "PENDING" },
  });
  await does(mentor.user, "review a step", () =>
    reviewStepSubmission({
      projectReviewId: waiting.id,
      decision,
      summary: "Read end to end. The limiter needs a test under load.",
    }),
  );
}

/** The final marking, with the same percentage for every criterion. */
export async function giveFinalMarking(
  mentor: Mentor,
  runId: string,
  decision: "PASS" | "FAIL",
  percent: number,
) {
  const scores = await scoreAll(runId, percent);
  const stepSubmissionIds = await workShown(runId);
  await does(mentor.user, "give the final marking", () =>
    finalizeProjectRun({
      projectRunId: runId,
      decision,
      summary: "Marked the handed-in work against every criterion of the guide.",
      scores,
      stepSubmissionIds,
    }),
  );
}

// ── The books ─────────────────────────────────────────────────────

const sum = (amounts: bigint[]) => amounts.reduce((total, amount) => total + amount, 0n);

/**
 * Everything about money that must be true at any moment:
 *  - every ledger transaction balances;
 *  - the cash account holds what was captured less what was refunded;
 *  - every captured payment has one invoice of its amount and the tax deducted from it, every refund one credit note of its amount;
 *  - every payment for an order item, a contract or a membership is posted under its own kind;
 *  - every completed mentor review has one fee, of the agreed amount, and nothing else has one.
 */
export async function checkBooks(when: string) {
  const [transactions, payments, refunds, invoices, reviews] = await Promise.all([
    db.ledgerTransaction.findMany({ include: { entries: { include: { account: true } } } }),
    db.payment.findMany({ where: { capturedAt: { not: null } } }),
    db.refund.findMany({ where: { status: "PROCESSED" } }),
    db.invoice.findMany({ where: { voidedAt: null } }),
    db.projectReview.findMany({
      where: { status: "COMPLETED", kind: { not: "AI_FIRST_PASS" } },
      select: { id: true, kind: true },
    }),
  ]);
  type Entry = (typeof transactions)[number]["entries"][number];
  const side = (entries: Entry[], direction: "DEBIT" | "CREDIT") =>
    sum(entries.filter((e) => e.direction === direction).map((e) => e.amountMinor));

  for (const { memo, entries } of transactions) {
    expect(side(entries, "DEBIT"), `${when}: “${memo}” balances`).toBe(side(entries, "CREDIT"));
  }
  const cash = transactions.flatMap((t) => t.entries).filter((e) => e.account.kind === "GATEWAY_CLEARING");
  const captured = sum(payments.map((p) => p.amountMinor));
  const refunded = sum(refunds.map((r) => r.amountMinor));
  expect(side(cash, "DEBIT") - side(cash, "CREDIT"), `${when}: cash`).toBe(captured - refunded);

  const pairs = (rows: Array<[string | null, bigint]>) =>
    rows.map(([id, amount]) => `${id} ${amount}`).sort();
  expect(
    pairs(invoices.filter((i) => i.kind !== "CREDIT_NOTE").map((i) => [i.paymentId, i.totalMinor])),
    `${when}: an invoice for each payment`,
  ).toEqual(pairs(payments.map((p) => [p.id, p.amountMinor + p.taxDeductedMinor])));
  expect(
    pairs(invoices.filter((i) => i.kind === "CREDIT_NOTE").map((i) => [i.refundId, i.totalMinor])),
    `${when}: a credit note for each refund`,
  ).toEqual(pairs(refunds.map((r) => [r.id, r.amountMinor])));

  const paidBy = (kind: string) =>
    transactions.filter((t) => t.kind === kind).map((t) => t.paymentId);
  const unique = (ids: Array<string | null>) => [...new Set(ids)].sort();
  const paidFor = (target: "orderId" | "licenseId" | "subscriptionId") =>
    payments.filter((p) => p[target]).map((p) => p.id).sort();
  // An order has one sale per item; a contract payment and a membership charge have one each.
  expect(unique(paidBy("SALE")), `${when}: sales`).toEqual(paidFor("orderId"));
  expect(paidBy("CONTRACT_PAYMENT").sort(), `${when}: contracts`).toEqual(paidFor("licenseId"));
  expect(paidBy("SUBSCRIPTION_SALE").sort(), `${when}: memberships`).toEqual(paidFor("subscriptionId"));

  const fees = transactions.filter((t) => t.kind === "MENTOR_FEE");
  expect(
    pairs(
      fees.map((t) => [
        t.projectReviewId,
        side(t.entries.filter((e) => e.account.ownerKind === "MENTOR"), "CREDIT"),
      ]),
    ),
    `${when}: a fee for each completed review`,
  ).toEqual(
    pairs(
      reviews.map((r) => [
        r.id,
        r.kind === "DEFENSE"
          ? TEST_FEES.defenseFeeMinor
          : r.kind === "MENTOR_FINAL"
            ? TEST_FEES.finalFeeMinor
            : TEST_FEES.checkpointFeeMinor,
      ]),
    ),
  );
  return { captured, refunded, fees: fees.length };
}
