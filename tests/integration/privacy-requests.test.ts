import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A person's copy of their data, and the erasure of their account. Above all: after an erasure they are looked for in every
 * text column of every table, and in the stand-ins of the suppliers, and may only be found where
 * `src/lib/privacy/personal-data.ts` allows it.
 */

const bucket = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://storage.example.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
  return { createSignedUrl: vi.fn(), remove: vi.fn() };
});
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ storage: { from: () => bucket } }),
}));

const chatService = vi.hoisted(() => ({ fake: null as unknown }));
vi.mock("@/lib/chat/current", async () => {
  const { createFakeChat } = await import("../support/fake-chat");
  chatService.fake = createFakeChat();
  const { provider } = chatService.fake as ReturnType<typeof createFakeChat>;
  return {
    CHAT_FLAG: "chat",
    chatConfigured: () => true,
    configuredProvider: async () => provider,
    chatProvider: async () => provider,
  };
});

const razorpay = vi.hoisted(() => ({
  fetchRazorpaySubscription: vi.fn(),
  cancelRazorpaySubscription: vi.fn(),
}));
vi.mock("@/lib/payments/razorpay", () => ({
  ...razorpay,
  razorpayProvider: { isConfigured: () => true },
  razorpayMode: () => "TEST",
}));

import { decideAppeal, requestAppeal } from "@/actions/appeals";
import { submitComplaint } from "@/actions/complaints";
import {
  downloadMyData,
  finishPrivacyRequest,
  openPrivacyRequest,
  requestErasure,
  sendDataCopyLink,
  stopMyErasure,
} from "@/actions/privacy";
import { finalizeProjectRun } from "@/actions/project-work";
import AdminPrivacyPage from "@/app/(admin)/admin/privacy/page";
import DataCopyPage from "@/app/(auth)/data-copy/[token]/page";
import DataPage from "@/app/(learn)/account/data/page";
import { POST as takeCopyRoute } from "@/app/api/data-copy/route";
import { saveReview } from "@/actions/reviews";
import { savePortfolio, sharePortfolio } from "@/actions/portfolio";
import { waitingInvitations } from "@/lib/auth/organizations";
import { publishNotice, recordConsent } from "@/lib/consent";
import { issueMissingProjectCredentials } from "@/lib/credentials/retry";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { activateSeatsForUser } from "@/lib/enterprise/roster";
import { addressHash } from "@/lib/portfolio/address";
import { findBlockers } from "@/lib/privacy/blockers";
import { eraseInDatabase, erasedAddress, runErasures } from "@/lib/privacy/erase";
import { buildCopy, copyAsText } from "@/lib/privacy/export";
import { PERSONAL_DATA, TABLE_RULES } from "@/lib/privacy/personal-data";
import { COPIES_PER_DAY } from "@/lib/privacy/requests";
import { BLOCKER_TEXT, ERASED, KEPT } from "@/lib/privacy/words";
import { tellStaffWhatWaits } from "@/lib/staff-work";

import type { Prisma } from "@/generated/prisma/client";

import { loadProductReviews } from "@/lib/reviews/public";

import type { createFakeChat } from "../support/fake-chat";
import { renderPage, textOf } from "../support/render";
import { readSchema } from "../support/schema-columns";
import { buy } from "./support/checkout";
import { databaseMessage } from "./support/database-error";
import {
  boughtProject,
  createCourse,
  createPlan,
  createProjectRun,
  createTenant,
  createUser,
  enrol,
  handInForFinal,
  scoreAll,
  type TestUser,
  workShown,
} from "./support/fixtures";
import { actAs } from "./support/session";

const DAY = 86_400_000;
const later = (days: number) => new Date(Date.now() + days * DAY);
const service = () => chatService.fake as ReturnType<typeof createFakeChat>;
const mail = vi.mocked(sendEmail);

/** In everything the person typed, and nowhere else. */
const TYPED = "zebrafish";
const PHONE = "+91 98765 01234";
const STAFF_NOTE = "Staff only: this looks like fraud.";

beforeEach(async () => {
  vi.clearAllMocks();
  mail.mockResolvedValue({ id: "test" });
  bucket.createSignedUrl.mockResolvedValue({ data: { signedUrl: "https://storage.example.test/signed" }, error: null });
  bucket.remove.mockResolvedValue({ error: null });
  razorpay.fetchRazorpaySubscription.mockResolvedValue({ status: "active", currentPeriodStart: null, currentPeriodEnd: null });
  razorpay.cancelRazorpaySubscription.mockResolvedValue(undefined);
  const fake = service();
  fake.rooms.clear();
  fake.users.clear();
  fake.failing.clear();
  fake.calls.length = 0;
  await db.featureFlag.create({ data: { key: "privacy-requests", enabled: true } });
});

const ok = <T>(result: { data?: T; serverError?: string; validationErrors?: unknown } | undefined) => {
  expect(result?.serverError).toBeUndefined();
  expect(result?.validationErrors).toBeUndefined();
  return result!.data as T;
};

/** Asks as this person, who signed in just now with Google. */
async function askErasure(person: TestUser, { removeCertificates = false, keepReviews = false } = {}) {
  actAs(person);
  ok(await requestErasure({ removeCertificates, keepReviews, understood: true }));
  return db.privacyRequest.findFirstOrThrow({ where: { userId: person.id, kind: "ERASE" }, orderBy: { createdAt: "desc" } });
}

/** Every text column of the database in which one of these is found, as "table.column". */
async function whereFound(needles: string[]): Promise<string[]> {
  const columns = await db.$queryRaw<Array<{ table_name: string; column_name: string }>>`
    SELECT c.table_name, c.column_name FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.table_name <> '_prisma_migrations'
      AND (c.data_type IN ('text', 'character varying', 'character', 'json', 'jsonb') OR c.udt_name IN ('_text', '_varchar'))
    ORDER BY 1, 2`;
  expect(columns.length).toBeGreaterThan(200);
  const found: string[] = [];
  for (const { table_name, column_name } of columns) {
    const [row] = await db.$queryRawUnsafe<Array<{ hits: bigint }>>(
      `SELECT count(*) AS hits FROM "${table_name}" WHERE EXISTS (
         SELECT 1 FROM unnest($1::text[]) needle WHERE position(lower(needle) IN lower("${column_name}"::text)) > 0)`,
      needles,
    );
    if (row!.hits > 0n) found.push(`${table_name}.${column_name}`);
  }
  return found;
}

/** Where the list allows a person to be found after their erasure. */
const ALLOWED = readSchema().flatMap(({ model, table, texts }) =>
  (TABLE_RULES[model]!.mayHold ?? []).map((field) => `${table}.${texts.get(field)}`),
);

/** One review of each, both with the short name. The first is changed once. */
async function writeReviews(person: TestUser, courseId: string, projectId: string) {
  actAs(person);
  const words = { stars: 4, showName: true, saysPassed: false, nameWasShown: false };
  ok(await saveReview({ ...words, productId: courseId, body: `The first words about ${TYPED} and the lessons.` }));
  ok(await saveReview({ ...words, productId: courseId, body: `Better words about ${TYPED} and the lessons.` }));
  ok(await saveReview({ ...words, productId: projectId, body: `The project about ${TYPED} took me two weeks.` }));
}

/** A page that others can open, at a new address after the first one was given up. */
async function publishPortfolio(person: TestUser) {
  await db.featureFlag.create({ data: { key: "portfolio", enabled: true } });
  actAs(person);
  const certificate = await db.credential.findFirstOrThrow({ where: { userId: person.id } });
  const page = {
    headline: TYPED,
    about: person.name,
    links: [{ label: TYPED, url: `https://example.test/${TYPED}/page` }],
    items: [{ credentialId: certificate.id, workUrl: "" }],
  };
  ok(await savePortfolio({ ...page, slug: `${TYPED}-old`, seen: null }));
  ok(await sharePortfolio({ visibility: "PUBLIC", inSearch: true }));
  const { updatedAt } = await db.portfolioProfile.findUniqueOrThrow({ where: { userId: person.id } });
  ok(await savePortfolio({ ...page, slug: `${TYPED}-new`, seen: updatedAt }));
}

/** Somebody who has used all of it: courses, homework, a project, chat, a college, money, a certificate. */
async function fullLife() {
  const ctx = await boughtProject({
    run: {
      status: "IN_PROGRESS",
      startedAt: later(-12),
      mentorKickoffAt: later(-10),
      dueAt: later(4),
      repoUrl: `https://example.test/${TYPED}`,
    },
  });
  const { learner: person, tenant, admin, mentor } = ctx;
  const other = await createUser();
  await db.user.update({
    where: { id: person.id },
    data: { phone: PHONE, image: `https://pictures.example.test/${TYPED}.png` },
  });
  const paid = await db.order.findFirstOrThrow({ where: { userId: person.id } });
  await db.order.update({ where: { id: paid.id }, data: { billingPhone: PHONE } });
  const payment = await db.payment.findFirstOrThrow({ where: { orderId: paid.id } });
  await db.refund.create({
    data: {
      paymentId: payment.id,
      orderItemId: ctx.item.id,
      amountMinor: 100n,
      currency: "INR",
      reason: "OTHER",
      status: "REJECTED",
      note: `${STAFF_NOTE} ${person.name}`,
      requestedById: person.id,
      decidedById: admin.id,
      decidedAt: new Date(),
    },
  });
  await db.webhookEvent.create({
    data: {
      provider: "RAZORPAY",
      mode: "TEST",
      eventRef: "evt_life",
      eventType: "payment.captured",
      signatureValid: true,
      rawBody: JSON.stringify({ email: person.email, contact: PHONE }),
      status: "PROCESSED",
      processedAt: new Date(),
    },
  });

  // ── The project: handed in, not passed, appealed, declined ──────────
  await handInForFinal(ctx);
  await db.stepSubmission.updateMany({
    where: { projectRunId: ctx.projectRun.id },
    data: { notes: `My ${TYPED} notes`, repoUrl: `https://example.test/${TYPED}/repo` },
  });
  actAs(mentor);
  ok(
    await finalizeProjectRun({
      projectRunId: ctx.projectRun.id,
      decision: "FAIL",
      summary: `${person.name}, the tests are missing.`,
      scores: await scoreAll(ctx.projectRun.id, 30),
      stepSubmissionIds: await workShown(ctx.projectRun.id),
    }),
  );
  actAs(person);
  ok(await requestAppeal({ projectRunId: ctx.projectRun.id, reason: `Please look at my ${TYPED} again, it works.` }));
  const appeal = await db.verdictAppeal.findFirstOrThrow();
  actAs(admin);
  ok(await decideAppeal({ decision: "DECLINED", appealId: appeal.id, note: "The marking follows the guide." }));

  // ── A course with homework, a quiz, a question and a certificate ────
  const { course, lesson } = await createCourse(tenant.id);
  await buy(person, [course.id]);
  const enrollment = await db.enrollment.findFirstOrThrow({ where: { userId: person.id, courseId: course.id } });
  const assignment = await db.courseAssignment.create({
    data: { organizationId: tenant.id, lessonId: lesson.id, title: "Essay", instructions: "Write", submissionKinds: ["TEXT"] },
  });
  const file = await db.mediaAsset.create({
    data: {
      uploadedById: person.id,
      bucket: "submissions",
      path: `user/${person.id}/${TYPED}.pdf`,
      filename: `${TYPED}.pdf`,
      mime: "application/pdf",
      status: "READY",
    },
  });
  await db.assignmentSubmission.create({
    data: {
      assignmentId: assignment.id,
      userId: person.id,
      enrollmentId: enrollment.id,
      text: `An essay about ${TYPED}`,
      status: "GRADED",
      feedback: `Good work, ${person.name}!`,
      gradedById: admin.id,
      gradedAt: new Date(),
      files: { create: { mediaAssetId: file.id } },
    },
  });
  const quiz = await db.quiz.create({ data: { organizationId: tenant.id, title: "Quiz" } });
  const question = await db.quizQuestion.create({
    data: {
      organizationId: tenant.id,
      quizId: quiz.id,
      type: "SHORT_TEXT",
      prompt: "Which fish?",
      correctText: "a secret answer",
    },
  });
  await db.quizAttempt.create({
    data: {
      quizId: quiz.id,
      userId: person.id,
      attemptNo: 1,
      seed: 1,
      maxPoints: 1,
      answers: { create: { questionId: question.id, textAnswer: TYPED } },
    },
  });
  const thread = await db.discussionThread.create({
    data: {
      organizationId: tenant.id,
      scopeType: "COURSE",
      courseId: course.id,
      authorId: person.id,
      title: `About the ${TYPED}`,
      body: `I am ${person.name} and I like ${TYPED}`,
      posts: { create: [{ authorId: other.id, body: "The answer of somebody else" }, { authorId: person.id, body: `Thanks, ${TYPED}` }] },
    },
  });
  await db.credential.create({
    data: {
      verificationCode: "CODE-1",
      userId: person.id,
      kind: "COURSE",
      courseId: course.id,
      enrollmentId: enrollment.id,
      holderName: person.name,
      title: "Course",
      issuerName: "Studio",
    },
  });

  // ── Two reviews, one of them changed, and what they wait for ────────
  await db.enrollment.update({ where: { id: enrollment.id }, data: { progressBps: 5000 } });
  await writeReviews(person, course.id, ctx.project.id);
  await db.productReview.updateMany({
    where: { userId: person.id, productId: course.id },
    data: { answer: "Thank you for your review.", answeredById: admin.id, answeredAt: new Date() },
  });
  await db.productReviewReport.create({
    data: {
      reviewId: (await db.productReview.findFirstOrThrow({ where: { userId: person.id, productId: course.id } })).id,
      reporterId: other.id,
      reason: "NOT_ABOUT_ITEM",
    },
  });
  const { course: wanted } = await createCourse(tenant.id);
  await db.productInterest.create({ data: { productId: wanted.id, userId: person.id, waiterKey: person.id, confirmedAt: new Date() } });
  const typed = await db.productInterest.create({
    data: { productId: course.id, email: person.email, waiterKey: randomUUID(), confirmedAt: new Date() },
  });
  const opens = later(1);
  await db.outboxEmail.create({
    data: {
      interestId: typed.id,
      kind: "notify-me",
      aboutId: course.id,
      aboutAt: opens,
      subject: "It is open",
      text: `To ${person.email}`,
      dueAt: opens,
      usefulUntil: new Date(opens.getTime() + 3_600_000),
      nextAttemptAt: opens,
    },
  });

  // ── The chat of the project, here and at the service ────────────────
  const chat = await db.chat.create({
    data: {
      organizationId: tenant.id,
      projectRunId: ctx.projectRun.id,
      readyAt: new Date(),
      closedAt: new Date(),
      members: { create: [{ userId: person.id, side: "STUDENT" }, { userId: mentor.id, side: "TEAM" }] },
      messages: {
        create: [
          { providerRef: "m1", authorId: person.id, body: `Hello, ${TYPED}`, sentAt: new Date() },
          { providerRef: "m2", authorId: mentor.id, body: "The mentor's own words", sentAt: new Date() },
        ],
      },
      reports: {
        create: { reporterId: person.id, reason: "OTHER", details: `About ${TYPED}`, closedAt: new Date(), closedById: admin.id },
      },
    },
  });
  await db.chatAccount.create({ data: { userId: person.id } });
  await db.chatBlock.create({ data: { blockerId: person.id, blockedId: other.id } });
  const sent = { body: `Hello, ${TYPED}`, announcement: false, sentAt: new Date(), deletedAt: null };
  service().users.set(person.id, person.name).set(mentor.id, mentor.name);
  service().rooms.set(chat.id, {
    open: false,
    members: new Map([[person.id, "STUDENT"], [mentor.id, "TEAM"]]),
    messages: [{ ...sent, ref: "m1", authorId: person.id }, { ...sent, ref: "m2", authorId: mentor.id, body: "The mentor's own words" }],
  });

  // ── A college that paid for them, one that only invited them, and a studio they teach at ──
  const college = await createTenant({ type: "COLLEGE" });
  const inviting = await createTenant({ type: "COLLEGE" });
  const studio = await createTenant();
  const licence = (organizationId: string) =>
    db.license.create({
      data: {
        organizationId,
        kind: "CATALOG",
        scopeAll: true,
        seats: 5,
        startsAt: later(-1),
        endsAt: later(100),
        status: "ACTIVE",
        activatedAt: new Date(),
      },
    });
  await db.membership.createMany({
    data: [
      { organizationId: college.tenant.id, userId: person.id, role: "ORG_STUDENT" },
      { organizationId: studio.tenant.id, userId: person.id, role: "ORG_INSTRUCTOR" },
    ],
  });
  await db.organization.update({ where: { id: studio.tenant.id }, data: { supportEmail: person.email } });
  const seat = { organizationId: college.tenant.id, licenseId: (await licence(college.tenant.id)).id };
  await db.licenseSeat.create({
    data: { ...seat, userId: person.id, inviteEmail: person.email, status: "ACTIVATED", activatedAt: new Date() },
  });
  const waiting = { organizationId: inviting.tenant.id, licenseId: (await licence(inviting.tenant.id)).id };
  await db.licenseSeat.create({ data: { ...waiting, inviteEmail: person.email, status: "INVITED" } });
  const invited = { email: person.email, role: "ORG_STUDENT" as const, expiresAt: later(100) };
  await db.invitation.createMany({
    data: [
      {
        ...invited,
        organizationId: college.tenant.id,
        inviterId: college.owner.id,
        tokenHash: "accepted",
        status: "ACCEPTED",
        acceptedById: person.id,
        respondedAt: new Date(),
      },
      { ...invited, organizationId: inviting.tenant.id, inviterId: inviting.owner.id, tokenHash: "pending" },
    ],
  });

  // ── A paid membership, and what is small ────────────────────────────
  const plan = await createPlan("PLUS", "Plus");
  const subscription = await db.subscription.create({
    data: { userId: person.id, planId: plan.id, mode: "TEST", providerSubRef: "sub_life", status: "ACTIVE" },
  });
  const notices = [
    await publishNotice({ purpose: "MARKETING_EMAIL", body: "News?" }),
    await publishNotice({ purpose: "MENTOR_NAME_PUBLIC", body: "Name?" }),
  ];
  for (const notice of notices) {
    await recordConsent(db, { userId: person.id, purpose: notice.purpose, noticeVersionId: notice.id, decision: "GRANTED" });
  }
  await db.account.create({
    data: { userId: person.id, providerId: "google", accountId: "google-1", accessToken: "secret-token" },
  });
  await db.session.create({
    data: {
      userId: person.id,
      token: "secret-session",
      expiresAt: later(5),
      ipAddress: "203.0.113.7",
      userAgent: "Firefox",
      browserSubscription: {
        create: {
          userId: person.id,
          endpoint: "https://updates.push.services.mozilla.com/wpush/v2/theirs",
          p256dh: "secret-push-key",
          auth: "secret-push-key",
          messages: {
            create: { kind: "result", key: "k", path: "/learn", usefulUntil: later(1), nextAttemptAt: new Date() },
          },
        },
      },
    },
  });
  await db.verification.createMany({
    data: [
      { identifier: `email-verification-otp-${person.email}`, value: "x", expiresAt: later(1) },
      { identifier: `email-verification-otp-not-${person.email}`, value: "somebody else", expiresAt: later(1) },
    ],
  });
  await publishPortfolio(person);
  await db.notification.create({ data: { userId: person.id, category: "PROJECT", title: `Hello ${person.name}` } });
  await db.noticePreference.create({
    data: { userId: person.id, kind: "chat-message", channel: "EMAIL", enabled: false, changedFrom: "PAGE" },
  });
  await db.noticeSettings.create({ data: { userId: person.id, quietFrom: 60, quietUntil: 420 } });
  const at = later(1);
  await db.outboxEmail.create({
    data: {
      userId: person.id,
      kind: "live-class",
      aboutId: course.id,
      aboutAt: at,
      subject: "Class",
      text: `Hi ${person.name}`,
      dueAt: at,
      usefulUntil: new Date(at.getTime() + 3_600_000),
      nextAttemptAt: at,
    },
  });
  await db.complaint.create({
    data: {
      number: "C-LIFE-1",
      kind: "OTHER",
      status: "CLOSED",
      userId: person.id,
      name: person.name,
      email: person.email,
      text: `I complain about ${TYPED}`,
      acknowledgeBy: later(2),
      resolveBy: later(30),
      acknowledgedAt: new Date(),
      answer: "Thank you.",
      closedAt: new Date(),
      closedById: admin.id,
    },
  });
  return { ...ctx, person, other, course, thread, chat, file, college, inviting, studio, subscription };
}

describe("a person with everything: copy, erasure, search", () => {
  it("gets all of it in the copy and nothing of others, and is found afterwards only where the list allows", async () => {
    const life = await fullLife();
    const { person, other, mentor, admin } = life;
    const needles = [person.name, person.email, PHONE];

    // ── The copy ──────────────────────────────────────────────────────
    actAs(person);
    const { filename, text } = ok(await downloadMyData({}));
    expect(filename).toMatch(/^my-data-\d{4}-\d\d-\d\d\.json$/);
    const copy = JSON.parse(text) as Record<string, unknown>;
    const parts = Object.values(PERSONAL_DATA).flatMap((rule) => ("copy" in rule ? [rule.copy] : []));
    expect(Object.keys(copy)).toEqual(expect.arrayContaining([...new Set(parts)]));
    for (const part of ["homework", "quizzes", "projects", "discussions", "chat", "portfolio", "complaints", "files", "reviews"]) {
      expect(JSON.stringify(copy[part]), part).toContain(TYPED);
    }
    expect(copy.account).toMatchObject({ name: person.name, email: person.email, phone: PHONE });
    expect(copy.waitingFor).toHaveLength(2);
    expect(copy.portfolio).toMatchObject({
      slug: `${TYPED}-new`,
      links: [{ label: TYPED }],
      items: [{ title: "Course" }],
      addressesYouGaveUp: [{}],
    });
    expect(text).toContain("The first words about");
    expect(copy.files).toEqual([expect.objectContaining({ link: "https://storage.example.test/signed" })]);
    expect(bucket.createSignedUrl.mock.calls[0]![1]).toBe(3600);
    expect(text).toContain("Good work");
    expect(text).toContain("The marking follows the guide.");
    for (const secret of [
      other.name, other.email, mentor.name, mentor.email, admin.name,
      STAFF_NOTE, "The mentor's own words", "The answer of somebody else", "a secret answer", "secret-token", "secret-session", "secret-push-key",
    ]) {
      expect(text, secret).not.toContain(secret);
    }
    expect(await db.privacyRequest.findFirstOrThrow({ where: { kind: "EXPORT" } })).toMatchObject({ status: "DONE" });

    // The search does find them while they are here.
    const before = await whereFound([...needles, TYPED]);
    expect(before.length).toBeGreaterThan(25);
    const entries = await db.ledgerEntry.count();
    const invoices = await db.invoice.findMany();
    const consents = await db.consentRecord.count();

    // ── The erasure ───────────────────────────────────────────────────
    const { id: requestId } = await askErasure(person);
    expect(mail.mock.calls.at(-1)![0]).toMatchObject({ to: person.email });
    expect(await runErasures(later(6))).toMatchObject({ accountsErased: 0, erasuresHeldUp: 0 });
    expect(await db.session.count({ where: { userId: person.id } })).toBe(1);
    mail.mockClear();
    vi.mocked(revalidatePath).mockClear();
    const when = later(8);
    expect(await runErasures(when)).toEqual({ accountsErased: 1, erasuresHeldUp: 0, erasuresUnfinished: 0 });

    // Somebody else's code stays, for an address that ends the same. It would be found below, so it goes now.
    expect((await db.verification.deleteMany({ where: { identifier: { contains: "-otp-" } } })).count).toBe(1);

    // ── The search ────────────────────────────────────────────────────
    const found = await whereFound(needles);
    expect(found.filter((column) => !ALLOWED.includes(column))).toEqual([]);
    // What the law, the college and the final marking keep, so the search is not empty by mistake.
    expect(found).toEqual(
      expect.arrayContaining([
        "invoices.buyer_name", "memberships.left_email", "memberships.left_name", "orders.billing_email",
        "orders.billing_name", "orders.billing_phone", "project_reviews.summary", "webhook_events.raw_body",
      ]),
    );
    expect(await whereFound([TYPED])).toEqual(["complaints.text"]);

    // ── Rows that go, and rows that stay ──────────────────────────────
    const { id: userId } = person;
    expect(await db.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({
      name: "Deleted account", email: erasedAddress(userId), phone: null, image: null, erasedAt: when,
    });
    for (const gone of [
      db.session.count({ where: { userId } }), db.account.count({ where: { userId } }), db.cart.count({ where: { userId } }),
      db.notification.count({ where: { userId } }), db.outboxEmail.count({ where: { userId } }),
      db.noticePreference.count({ where: { userId } }), db.noticeSettings.count({ where: { userId } }),
      db.browserSubscription.count(), db.browserMessage.count(),
      db.portfolioProfile.count({ where: { userId } }), db.portfolioLink.count(), db.portfolioItem.count(), db.submissionFile.count(), db.chatBlock.count(),
      db.mediaAsset.count({ where: { uploadedById: userId } }), db.productReview.count(), db.productReviewVersion.count(),
      db.productReviewReport.count(), db.productInterest.count(),
    ]) {
      expect(await gone).toBe(0);
    }
    // Both addresses wait for their time, and nothing says whose they were.
    const held = await db.portfolioHeldAddress.findMany();
    expect(new Set(held.map((h) => h.addressHash))).toEqual(new Set([addressHash(`${TYPED}-old`), addressHash(`${TYPED}-new`)]));
    expect(held.map((h) => h.userId)).toEqual([null, null]);
    expect(await db.ledgerEntry.count()).toBe(entries);
    expect(await db.invoice.findMany()).toEqual(invoices);
    // The pages of both items are built anew, because their average has changed.
    const rebuilt = vi.mocked(revalidatePath).mock.calls.map(([path]) => path);
    expect(rebuilt).toEqual(
      expect.arrayContaining([`/courses/${life.tenant.slug}/${life.course.slug}`, `/projects/${life.tenant.slug}/${life.project.slug}`]),
    );
    // Every answer stays, and each yes is taken back: marketing, the name of a mentor, the name on reviews, the portfolio.
    expect(await db.consentRecord.count()).toBe(consents + 4);
    expect(await db.credential.findFirstOrThrow({ where: { userId } })).toMatchObject({ holderName: "Name removed", revokedAt: null });
    expect(await db.discussionPost.findFirstOrThrow({ where: { authorId: other.id } })).toMatchObject({
      body: "The answer of somebody else",
    });
    // The college keeps its record, the studio does not.
    expect(await db.membership.findFirstOrThrow({ where: { userId, organizationId: life.college.tenant.id } })).toMatchObject({
      status: "REMOVED", leftName: person.name, leftEmail: person.email,
    });
    expect(await db.membership.findFirstOrThrow({ where: { userId, organizationId: life.studio.tenant.id } })).toMatchObject({
      status: "REMOVED", leftName: null, leftEmail: null,
    });

    // ── The suppliers ─────────────────────────────────────────────────
    expect(service().users.has(userId)).toBe(false);
    expect(service().rooms.get(life.chat.id)!.messages.map((m) => m.authorId)).toEqual([mentor.id]);
    expect(bucket.remove).toHaveBeenCalledWith([life.file.path]);
    expect(razorpay.cancelRazorpaySubscription.mock.calls).toEqual([["sub_life", false]]);
    expect(await db.subscription.findUniqueOrThrow({ where: { id: life.subscription.id } })).toMatchObject({ status: "CANCELLED" });

    // ── The request, and the last email ───────────────────────────────
    expect(await db.privacyRequest.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({
      status: "DONE", erasedAt: when, completedAt: when,
    });
    expect(mail.mock.calls.filter(([m]) => m.to === person.email)).toHaveLength(1);
    mail.mockClear();
    expect(await runErasures(later(9))).toEqual({ accountsErased: 0, erasuresHeldUp: 0, erasuresUnfinished: 0 });
    expect(mail).not.toHaveBeenCalled();

    // ── The same address, a new person ────────────────────────────────
    const again = await db.user.create({ data: { name: "New", email: person.email, emailVerified: true } });
    expect(await activateSeatsForUser(again.id, again.email)).toBe(0);
    expect(await waitingInvitations(again.id)).toEqual([]);
    expect(await db.licenseSeat.count({ where: { inviteEmail: person.email } })).toBe(0);
    expect(await db.enrollment.count({ where: { userId: again.id } })).toBe(0);
  });
});

describe("reviews that the person keeps", () => {
  it("stay as written, without the name and the earlier texts, and what they did to reviews of others stays", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const { course: second } = await createCourse(tenant.id);
    const [person, other] = [await createUser(), await createUser()];
    for (const { id } of [course, second]) await enrol(person, id, { progressBps: 5000 });
    await enrol(other, course.id, { progressBps: 5000 });
    await writeReviews(person, course.id, second.id);
    // One that staff took down is of no use to anybody.
    await db.productReview.updateMany({
      where: { userId: person.id, productId: second.id },
      data: { status: "TAKEN_DOWN", takenDownReason: "ADVERTISING", takenDownById: other.id, takenDownAt: new Date() },
    });
    actAs(other);
    ok(await saveReview({ productId: course.id, stars: 2, body: "Another opinion about it all.", showName: false, saysPassed: false, nameWasShown: false }));
    const theirs = await db.productReview.findFirstOrThrow({ where: { userId: other.id } });
    await db.productReviewReport.create({ data: { reviewId: theirs.id, reporterId: person.id, reason: "INSULT" } });
    // As somebody of the studio, before they left it.
    await db.productReview.update({
      where: { id: theirs.id },
      data: { answer: "Thank you for telling us.", answeredById: person.id, answeredAt: new Date() },
    });

    const { id } = await askErasure(person, { keepReviews: true });
    expect(await db.privacyRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ keepReviews: true });
    expect(await runErasures(later(8))).toMatchObject({ accountsErased: 1 });

    expect(await db.productReview.findMany({ where: { userId: person.id } })).toEqual([
      expect.objectContaining({
        productId: course.id, status: "PUBLISHED", showName: false, saysPassed: false,
        body: `Better words about ${TYPED} and the lessons.`,
      }),
    ]);
    expect(await whereFound([TYPED])).toEqual(["product_reviews.body"]);
    expect(await db.productReviewVersion.count()).toBe(0);
    expect(await db.productReview.findUniqueOrThrow({ where: { id: theirs.id } })).toMatchObject({ answeredById: person.id });
    expect(await db.productReviewReport.count({ where: { reporterId: person.id } })).toBe(1);
    const shown = await loadProductReviews({ id: course.id, organizationId: tenant.id });
    expect(shown.reviews.map((r) => r.by)).toEqual(["A student", "A student"]);
  });
});

describe("the certificate", () => {
  it("goes too when the person asks for it, and the daily job makes no new one", async () => {
    const { tenant } = await createTenant();
    const person = await createUser();
    const { projectRun } = await createProjectRun({ organizationId: tenant.id, learnerId: person.id, run: { status: "PASSED" } });
    await issueMissingProjectCredentials();
    expect(await db.credential.count({ where: { projectRunId: projectRun.id } })).toBe(1);
    await askErasure(person, { removeCertificates: true });
    expect(await runErasures(later(8))).toMatchObject({ accountsErased: 1 });
    await issueMissingProjectCredentials(later(9));
    expect(await db.credential.count()).toBe(0);
  });
});

describe("stopping it", () => {
  it("works until it has happened, and a second request can follow", async () => {
    const person = await createUser();
    const { id } = await askErasure(person);
    expect((await requestErasure({ removeCertificates: false, keepReviews: false, understood: true }))?.serverError).toContain("open request");
    ok(await stopMyErasure());
    expect(await runErasures(later(8))).toMatchObject({ accountsErased: 0 });
    expect(await db.privacyRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "WITHDRAWN" });
    await askErasure(person);
    expect(await runErasures(later(8))).toMatchObject({ accountsErased: 1 });
    expect((await stopMyErasure())?.serverError).toBe("There is nothing to stop.");
  });

  it("two runs at once erase once", async () => {
    const { id } = await askErasure(await createUser());
    const outcomes = await Promise.all([eraseInDatabase(id, later(8)), eraseInDatabase(id, later(8))]);
    expect(outcomes.filter((o) => o === "changed")).toHaveLength(1);
    expect(await db.auditLog.count({ where: { action: "user.erased" } })).toBe(1);
  });

  it("is not offered while the switch is off", async () => {
    await db.featureFlag.update({ where: { key: "privacy-requests" }, data: { enabled: false } });
    actAs(await createUser());
    expect((await requestErasure({ removeCertificates: false, keepReviews: false, understood: true }))?.serverError).toContain("not open yet");
    expect((await downloadMyData({}))?.serverError).toContain("not open yet");
  });
});

describe("what holds it up", () => {
  it("the only owner of an organisation is told once, and erased after handing it over", async () => {
    const { tenant, owner } = await createTenant();
    const { id } = await askErasure(owner);
    mail.mockClear();
    expect(await runErasures(later(8))).toMatchObject({ accountsErased: 0, erasuresHeldUp: 1 });
    expect(await db.privacyRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "BLOCKED", blockedBy: ["ONLY_OWNER"],
    });
    expect(await db.user.findUniqueOrThrow({ where: { id: owner.id } })).toMatchObject({ email: owner.email, erasedAt: null });
    await runErasures(later(9));
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail.mock.calls[0]![0].text).toContain("only owner of an organisation");

    const next = await createUser();
    await db.membership.create({ data: { organizationId: tenant.id, userId: next.id, role: "ORG_OWNER" } });
    expect(await runErasures(later(10))).toMatchObject({ accountsErased: 1 });
    expect(await db.privacyRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "DONE", blockedBy: [] });
  });

  it("an open refund, dispute, complaint, payment or project", async () => {
    const { learner, item } = await boughtProject();
    const blockers = () => findBlockers(db, learner.id);
    expect(await blockers()).toEqual(["RUNNING_PROJECT"]);

    const payment = await db.payment.findFirstOrThrow();
    const refund = await db.refund.create({
      data: { paymentId: payment.id, orderItemId: item.id, amountMinor: 100n, currency: "INR", reason: "OTHER", requestedById: learner.id },
    });
    expect(await blockers()).toEqual(["OPEN_REFUND", "RUNNING_PROJECT"]);
    // It failed at the bank: the money is still owed.
    await db.refund.update({ where: { id: refund.id }, data: { status: "FAILED" } });
    expect(await blockers()).toEqual(["OPEN_REFUND", "RUNNING_PROJECT"]);
    await db.refund.update({ where: { id: refund.id }, data: { failureClosedAt: new Date() } });

    await db.paymentDispute.create({
      data: {
        provider: "RAZORPAY", mode: "TEST", providerDisputeRef: "disp_1", providerPaymentRef: payment.providerPaymentRef!,
        paymentId: payment.id, status: "OPEN", amountMinor: 100n, currency: "INR", lastEventAt: new Date(),
      },
    });
    await db.order.create({
      data: { userId: learner.id, status: "PENDING_PAYMENT", billingName: "A", billingEmail: learner.email, expiresAt: later(0.01) },
    });
    // From the same address, without signing in.
    actAs(null);
    ok(await submitComplaint({ kind: "OTHER", name: "A", email: learner.email, text: "Something is wrong here." }));
    expect(await blockers()).toEqual(["OPEN_PAYMENT", "OPEN_DISPUTE", "OPEN_COMPLAINT", "RUNNING_PROJECT"]);
    expect(await findBlockers(db, learner.id, later(2))).not.toContain("OPEN_PAYMENT");
  });

  it("a mentor with a project or with fees we owe, and staff", async () => {
    const ctx = await boughtProject({ run: { status: "IN_PROGRESS", startedAt: later(-3), mentorKickoffAt: later(-2), dueAt: later(5) } });
    expect(await findBlockers(db, ctx.mentor.id)).toEqual(["MENTOR_WORK"]);
    await handInForFinal(ctx);
    actAs(ctx.mentor);
    ok(
      await finalizeProjectRun({
        projectRunId: ctx.projectRun.id,
        decision: "PASS",
        summary: "Well done, all of it works.",
        scores: await scoreAll(ctx.projectRun.id, 90),
        stepSubmissionIds: await workShown(ctx.projectRun.id),
      }),
    );
    expect(await findBlockers(db, ctx.mentor.id)).toEqual(["MENTOR_FEES"]);

    actAs(ctx.admin);
    expect(await findBlockers(db, ctx.admin.id)).toEqual(["STAFF_ACCOUNT"]);
    expect((await requestErasure({ removeCertificates: false, keepReviews: false, understood: true }))?.serverError).toContain("staff account");
  });

  it("a mentor to whom nothing is owed leaves an empty profile", async () => {
    const mentor = await createUser();
    await db.mentorProfile.create({
      data: { userId: mentor.id, headline: `Builds ${TYPED}`, bio: mentor.name, expertiseTags: [TYPED], status: "ACTIVE" },
    });
    await askErasure(mentor);
    expect(await runErasures(later(8))).toMatchObject({ accountsErased: 1 });
    expect(await whereFound([mentor.name, mentor.email, TYPED])).toEqual([]);
    expect(await db.mentorProfile.findFirstOrThrow()).toMatchObject({ status: "EXITED", headline: "Former mentor" });
  });

  it("a mentor's own meeting link goes from past calls, which stay with their outcome", async () => {
    const { tenant } = await createTenant();
    const learner = await createUser();
    const { mentor, projectRun, assignment } = await createProjectRun({
      organizationId: tenant.id,
      learnerId: learner.id,
      run: { status: "PASSED" },
    });
    await db.liveSession.create({
      data: {
        organizationId: tenant.id,
        purpose: "KICKOFF",
        projectRunId: projectRun.id,
        mentorAssignmentId: assignment.id,
        hostId: mentor.id,
        title: "Kickoff",
        scheduledStartAt: later(-10),
        scheduledEndAt: later(-9.9),
        joinUrl: "https://meet.example.test/of-the-mentor",
        status: "ENDED",
        outcome: "HELD",
        outcomeAt: later(-9.9),
        outcomeById: learner.id,
      },
    });
    await askErasure(mentor);
    expect(await runErasures(later(8))).toMatchObject({ accountsErased: 1 });
    expect(await db.liveSession.findFirstOrThrow()).toMatchObject({ joinUrl: null, outcome: "HELD", hostId: mentor.id });
  });
});

describe("a supplier that does not answer", () => {
  it("leaves the request open and is asked again, while the person is gone here", async () => {
    const person = await createUser();
    await db.chatAccount.create({ data: { userId: person.id } });
    service().users.set(person.id, person.name);
    const { id } = await askErasure(person);
    mail.mockClear();
    service().failing.add("deleteUser");
    expect(await runErasures(later(8))).toEqual({ accountsErased: 1, erasuresHeldUp: 0, erasuresUnfinished: 1 });
    expect(await db.privacyRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "OPEN", completedAt: null });
    expect(await whereFound([person.name, person.email])).toEqual([]);
    // It can't be stopped any more.
    actAs(person);
    expect((await stopMyErasure())?.serverError).toBe("There is nothing to stop.");

    service().failing.clear();
    expect(await runErasures(later(9))).toEqual({ accountsErased: 0, erasuresHeldUp: 0, erasuresUnfinished: 0 });
    expect(await db.privacyRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "DONE" });
    expect(service().users.has(person.id)).toBe(false);
    expect(mail).toHaveBeenCalledTimes(1);
  });
});

describe("the copy", () => {
  it("asks somebody with a password for it, and is made a few times a day at most", async () => {
    const person = await createUser();
    actAs(person);
    const { id } = await db.account.create({
      data: { userId: person.id, providerId: "credential", accountId: person.id, password: "hash" },
    });
    expect((await downloadMyData({}))?.serverError).toBe("Enter your password.");
    await db.account.delete({ where: { id } });
    for (let i = 0; i < COPIES_PER_DAY; i += 1) ok(await downloadMyData({}));
    expect((await downloadMyData({}))?.serverError).toContain("several copies today");
  });
});

describe("staff", () => {
  it("turn a complaint into a request, are reminded, and answer it", async () => {
    const person = await createUser();
    const admin = await createUser({ role: "admin" });
    actAs(person);
    ok(await submitComplaint({ kind: "PERSONAL_DATA", name: "A", email: person.email, text: "Please correct my old address." }));
    const complaint = await db.complaint.findFirstOrThrow();
    actAs(admin);
    ok(await openPrivacyRequest({ complaintId: complaint.id, kind: "CORRECT", checkedWhoItIs: true }));
    expect(await db.complaint.findUniqueOrThrow({ where: { id: complaint.id } })).toMatchObject({ status: "CLOSED" });
    const request = await db.privacyRequest.findFirstOrThrow();
    expect(request).toMatchObject({ kind: "CORRECT", status: "OPEN", userId: person.id, handledById: admin.id });

    expect(await tellStaffWhatWaits()).toEqual({ staffToldWhatWaits: 1 });
    expect(await tellStaffWhatWaits()).toEqual({ staffToldWhatWaits: 0 });

    mail.mockClear();
    ok(await finishPrivacyRequest({ requestId: request.id, outcome: "DONE", note: "We have corrected the address." }));
    expect(mail.mock.calls[0]![0]).toMatchObject({ to: person.email });
    expect(await tellStaffWhatWaits(later(2))).toEqual({ staffToldWhatWaits: 0 });
  });

  it("open an erasure for somebody who can't sign in: the account's own address hears of it", async () => {
    const person = await createUser();
    const admin = await createUser({ role: "admin" });
    actAs(null);
    ok(await submitComplaint({ kind: "PERSONAL_DATA", name: "A", email: person.email, text: "Please erase my account." }));
    const { id: complaintId } = await db.complaint.findFirstOrThrow();
    actAs(admin);
    mail.mockClear();
    ok(await openPrivacyRequest({ complaintId, kind: "ERASE", checkedWhoItIs: true }));
    expect(mail.mock.calls[0]![0]).toMatchObject({ to: person.email, subject: expect.stringContaining("will be erased") });
    const { id: requestId } = await db.privacyRequest.findFirstOrThrow();
    // Only the daily job erases.
    expect((await finishPrivacyRequest({ requestId, outcome: "DONE", note: "I did it by hand." }))?.serverError).toBeDefined();
    expect(await runErasures(later(8))).toMatchObject({ accountsErased: 1 });
  });

  it("are the only ones who can", async () => {
    actAs(await createUser());
    const id = crypto.randomUUID();
    expect((await sendDataCopyLink({ requestId: id, checkedBy: "PHONE" }))?.serverError).toBe("Admin access required.");
    expect((await openPrivacyRequest({ complaintId: id, kind: "ERASE", checkedWhoItIs: true }))?.serverError).toBe("Admin access required.");
    expect((await finishPrivacyRequest({ requestId: id, outcome: "DONE", note: "Not allowed at all." }))?.serverError).toBe("Admin access required.");
  });
});

describe("a refund that staff started", () => {
  it("is in the copy with our reason, not as the person's words, and the reason goes with the erasure", async () => {
    const { learner: person, admin, item, projectRun } = await boughtProject();
    const payment = await db.payment.findFirstOrThrow();
    const note = `${person.name} was charged for the wrong project.`;
    const { id } = await db.refund.create({
      data: {
        paymentId: payment.id, orderItemId: item.id, amountMinor: 100n, currency: "INR", reason: "GOODWILL", note,
        status: "REJECTED", requestedById: admin.id, decidedById: admin.id, decidedAt: new Date(),
      },
    });
    await db.projectRun.update({ where: { id: projectRun.id }, data: { status: "WITHDRAWN" } });
    const copy = copyAsText(await buildCopy(person.id));
    expect(copy).toContain(`"ourReason": "${note}"`);
    expect(copy).toContain('"youWrote": null');

    const request = await askErasure(person);
    expect(await eraseInDatabase(request.id, later(8))).toHaveProperty("note");
    expect((await db.refund.findUniqueOrThrow({ where: { id } })).note).toBeNull();
  });
});

describe("somebody who can't sign in", () => {
  /** Blocked, and asked for a copy on the complaints page without signing in. */
  async function blockedAndAsking() {
    const person = await createUser();
    const reason = "The account was used to attack or disturb the service.";
    await db.user.update({ where: { id: person.id }, data: { banned: true, banReason: reason } });
    const admin = await createUser({ role: "admin" });
    actAs(null);
    ok(await submitComplaint({ kind: "PERSONAL_DATA", name: "A", email: person.email, text: "Please send me a copy of my data." }));
    const { id: complaintId } = await db.complaint.findFirstOrThrow({ where: { email: person.email } });
    actAs(admin);
    mail.mockClear();
    ok(await openPrivacyRequest({ complaintId, kind: "EXPORT", checkedWhoItIs: true }));
    const { answer } = await db.complaint.findUniqueOrThrow({ where: { id: complaintId } });
    const { id: requestId } = await db.privacyRequest.findFirstOrThrow({ where: { userId: person.id } });
    const send = async () => {
      mail.mockClear();
      expect(ok(await sendDataCopyLink({ requestId, checkedBy: "MAILBOX" }))).toEqual({ mailed: true });
      expect(mail.mock.calls[0]![0]).toMatchObject({ to: person.email, kind: "case" });
      return mail.mock.calls[0]![0].action!.url.split("/data-copy/")[1]!;
    };
    return { person, admin, reason, answer, requestId, send };
  }
  const take = (token: string) =>
    takeCopyRoute(new Request("http://localhost/api/data-copy", { method: "POST", body: new URLSearchParams({ token }) }));
  const open = (token: string) => DataCopyPage({ params: Promise.resolve({ token }) });
  const ENDED = "/data-copy/ended";

  it("gets the copy with one link, once, and reads in it why the account is blocked", async () => {
    const { person, admin, reason, answer, requestId, send } = await blockedAndAsking();
    // The answer sends nobody back to where they came from.
    expect(answer).toContain("you don't have to do anything");
    expect(answer).not.toContain("new complaint");
    const token = await send();
    const made = await db.auditLog.findFirstOrThrow({ where: { action: "privacy.copy_link_made" }, include: { changes: true } });
    expect(made).toMatchObject({ actorId: admin.id, entityId: requestId, changes: [{ field: "checkedBy", after: "MAILBOX" }] });
    // The link itself is nowhere in the database.
    expect(await whereFound([token, token.split(".")[2]!])).toEqual([]);
    expect(textOf(await renderPage(await AdminPrivacyPage()))).toContain("A link to the copy was made on");

    actAs(null);
    // A mail program that opens the link uses nothing up, and the page names nobody.
    for (let i = 0; i < 2; i += 1) expect(textOf(await renderPage(await open(token)))).not.toContain(person.email);
    const answers = await Promise.all([take(token), take(token)]);
    const [got] = answers.filter((a) => a.status === 200);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 303]);
    expect(got!.headers.get("cache-control")).toBe("no-store");
    expect(got!.headers.get("content-disposition")).toMatch(/^attachment; filename="my-data-/);
    expect(await got!.json()).toMatchObject({ account: { id: person.id, email: person.email, blocked: { reason } } });
    expect(await db.privacyRequest.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({ status: "DONE" });
    expect(await db.auditLog.count({ where: { action: "privacy.copy_made", entityId: requestId } })).toBe(1);
    expect((await take(token)).headers.get("location")).toBe(ENDED);
    await expect(open(token)).rejects.toThrow(`REDIRECT:${ENDED}`);
  });

  it("gets nothing with a link that is changed, too old, for another request, or after the address changed", async () => {
    const [mine, other] = [await blockedAndAsking(), await blockedAndAsking()];
    const token = await mine.send();
    const [id, ends, signature] = token.split(".");
    const wrong = [
      "", "x", `${id}.${ends}.`, `${id}.${ends}`,
      `${id}.${Number(ends) + 1}.${signature}`,
      `${other.requestId}.${ends}.${signature}`,
      `${token}x`,
    ];
    for (const t of wrong) expect((await take(t)).headers.get("location"), t).toBe(ENDED);
    vi.useFakeTimers({ toFake: ["Date"], now: later(2.01) });
    expect((await take(token)).status).toBe(303);
    vi.useRealTimers();

    await db.featureFlag.update({ where: { key: "privacy-requests" }, data: { enabled: false } });
    expect((await take(token)).status).toBe(303);
    actAs(mine.admin);
    expect((await sendDataCopyLink({ requestId: mine.requestId, checkedBy: "PHONE" }))?.serverError).toContain("privacy-requests");
    await db.featureFlag.update({ where: { key: "privacy-requests" }, data: { enabled: true } });

    await db.user.update({ where: { id: mine.person.id }, data: { email: "moved@example.test" } });
    expect((await take(token)).status).toBe(303);
    await db.user.update({ where: { id: mine.person.id }, data: { email: mine.person.email } });
    expect((await take(token)).status).toBe(200);
  });

  it("gets no link for a request that is not for a copy, is closed, or without a word on how it was checked", async () => {
    const { requestId, admin, person } = await blockedAndAsking();
    actAs(admin);
    expect(await sendDataCopyLink({ requestId } as never)).toHaveProperty("validationErrors");
    const correction = await db.privacyRequest.create({ data: { userId: person.id, kind: "CORRECT", dueAt: later(30) } });
    ok(await finishPrivacyRequest({ requestId, outcome: "REFUSED", note: "We could not make sure who is asking." }));
    for (const id of [correction.id, requestId]) {
      expect((await sendDataCopyLink({ requestId: id, checkedBy: "PHONE" }))?.serverError).toContain("has changed");
    }
  });
});

describe("the database", () => {
  it("refuses a request whose parts do not agree", async () => {
    const { id: userId } = await createUser();
    const make = (data: Partial<Prisma.PrivacyRequestUncheckedCreateInput>) =>
      db.privacyRequest.create({ data: { userId, kind: "ERASE", dueAt: later(30), startsAt: later(7), ...data } });
    const refused = (rule: string) => (err: unknown) => databaseMessage(err).includes(rule);
    await expect(make({ startsAt: null })).rejects.toSatisfy(refused("fields_match_kind"));
    await expect(make({ kind: "EXPORT", startsAt: null, keepReviews: true })).rejects.toSatisfy(refused("fields_match_kind"));
    await expect(make({ kind: "EXPORT" })).rejects.toSatisfy(refused("fields_match_kind"));
    await expect(make({ status: "BLOCKED" })).rejects.toSatisfy(refused("blocked_says_why"));
    await expect(make({ blockedBy: ["ONLY_OWNER"] })).rejects.toSatisfy(refused("blocked_says_why"));
    const done = { status: "DONE", completedAt: new Date(), outcomeNote: "Done." } as const;
    // Nothing was erased.
    await expect(make(done)).rejects.toSatisfy(refused("completion_matches_status"));
    await expect(make({ ...done, erasedAt: new Date(), outcomeNote: " " })).rejects.toSatisfy(refused("completion_matches_status"));
    await make({ ...done, erasedAt: new Date() });
    await make({ status: "WAITING_PERIOD" });
  });
});

describe("the pages", () => {
  it("say what goes, what stays and what is in the way, and then when it happens", async () => {
    const { owner } = await createTenant();
    actAs(owner);
    const before = textOf(await renderPage(DataPage()));
    for (const line of [...ERASED, ...KEPT, BLOCKER_TEXT.ONLY_OWNER]) expect(before).toContain(line);
    await askErasure(owner);
    const after = textOf(await renderPage(DataPage()));
    expect(after).toContain("Your account will be erased");
    expect(after).toContain(BLOCKER_TEXT.ONLY_OWNER);
    expect(after).not.toContain("What goes");
  });

  it("show staff the nearest deadline first", async () => {
    const [first, second] = [await createUser(), await createUser()];
    await db.privacyRequest.create({ data: { userId: second.id, kind: "EXPORT", dueAt: later(20) } });
    await db.privacyRequest.create({ data: { userId: first.id, kind: "CORRECT", dueAt: later(-1) } });
    actAs(await createUser({ role: "admin" }));
    const page = textOf(await renderPage(AdminPrivacyPage()));
    expect(page.indexOf(first.email)).toBeGreaterThan(0);
    expect(page.indexOf(first.email)).toBeLessThan(page.indexOf(second.email));
    expect(page).toContain("past its deadline");
  });
});
