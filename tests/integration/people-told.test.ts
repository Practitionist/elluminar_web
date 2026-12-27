import { randomBytes, randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // Set before `@/env` is first read. Not real keys: nothing is sent (support/fake-push.ts).
  process.env.WEB_PUSH_PUBLIC_KEY = "test-public-key";
  process.env.WEB_PUSH_PRIVATE_KEY = "test-private-key";
});

import { addToCart } from "@/actions/cart";
import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { cancelCohort, reviewCourse, submitCourseForReview } from "@/actions/course";
import { createThread } from "@/actions/discussions";
import { setKickoffLink } from "@/actions/kickoff";
import { submitAssignment } from "@/actions/learning";
import { cancelLiveSession, rescheduleLiveSession, scheduleLiveSession, setLiveSessionLink } from "@/actions/live";
import { applyAsMentor, vetMentor } from "@/actions/mentor";
import { chooseNotice } from "@/actions/notifications";
import { decideRefund, requestRefund } from "@/actions/refunds";
import { reviewTenant } from "@/actions/tenant";
import AdminDashboardPage from "@/app/(admin)/admin/page";
import DiscussionPage from "@/app/(learn)/learn/courses/[courseId]/discussions/[threadId]/page";
import OrdersPage from "@/app/(learn)/learn/orders/page";
import OnboardingPage from "@/app/onboarding/page";
import { allowBrowser } from "@/lib/browser-messages/devices";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { COHORT_DAILY_LIMIT, REFUND_DAILY_LIMIT } from "@/lib/email/outbox";
import { istDay, istDayStart } from "@/lib/ist";
import { setQuietHours } from "@/lib/notices/settings";
import { sweepBrowserMessages, sweepReminders } from "@/lib/reminders";
import { loadStaffWork, menuNumbers, tellStaffWhatWaits } from "@/lib/staff-work";

import { renderPage, textOf } from "../support/render";
import { buy } from "./support/checkout";
import { staffOn } from "./support/clock";
import { databaseMessage } from "./support/database-error";
import { fakeProvider } from "./support/fake-provider";
import { fakePush } from "./support/fake-push";
import {
  boughtProject,
  createCohort,
  createCourse,
  createTenant,
  createUser,
  enrol,
  TEST_SETTINGS,
  type TestUser,
} from "./support/fixtures";
import { openShop } from "./support/journey";
import { actAs, runAs } from "./support/session";

/** Nobody waits in silence (issue #165, G2, G3, G6 and G17): who is told what, how, and only once. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const fromNow = (ms: number) => new Date(Date.now() + ms);
const mail = vi.mocked(sendEmail);
const mailsTo = (person: { email: string }) => mail.mock.calls.map(([m]) => m).filter((m) => m.to === person.email);
const notices = (person: { id: string }) =>
  db.notification.findMany({ where: { userId: person.id }, orderBy: { createdAt: "asc" } });
const staffMember = () => createUser({ role: "admin" });
/** A time in India, so many days from today. */
const at = (day: number, hour: number) => istDayStart(istDay(new Date()) + day, hour);

beforeEach(() => {
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
});
afterEach(() => void vi.useRealTimers());

const REASON = "You finished more than half of the course.";

async function askedForRefund() {
  const { tenant } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const [student, staff] = [await createUser(), await staffMember()];
  const { orderId } = await buy(student, [course.id]);
  const item = await db.orderItem.findFirstOrThrow({ where: { orderId } });
  actAs(student);
  expect((await requestRefund({ orderItemId: item.id, note: "I have no time." }))?.serverError).toBeUndefined();
  const refund = await db.refund.findFirstOrThrow({ where: { orderItemId: item.id } });
  const refuse = (reason = REASON) =>
    runAs(staff, () => decideRefund({ refundId: refund.id, decision: "REJECTED", reason }));
  return { student, staff, item, refund, refuse };
}

describe("a refund that is refused", () => {
  it("needs a reason, which the student reads in the app, by email and on the orders page, once", async () => {
    const { student, refund, refuse } = await askedForRefund();
    expect((await refuse("   no    "))?.validationErrors).toBeDefined();
    const clicks = await Promise.all([refuse(), refuse()]);
    expect(clicks.filter((c) => c?.serverError)).toHaveLength(1);
    // What the student wrote stays theirs.
    expect(await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).toMatchObject({
      status: "REJECTED",
      note: "I have no time.",
      refusalReason: REASON,
    });
    await sweepReminders();
    await sweepReminders();
    const told = (await notices(student)).filter((n) => n.title === "Your refund request was refused");
    expect(told).toMatchObject([{ body: expect.stringContaining(REASON), actionUrl: "/learn/orders" }]);
    const mails = mailsTo(student).filter((m) => m.subject.startsWith("Your refund request was refused"));
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ kind: "payment", action: { url: expect.stringMatching(/\/learn\/orders$/) } });
    expect(mails[0]!.text).toContain(REASON);
    expect(mails[0]!.text).toContain("/complaints");

    actAs(student);
    const page = textOf(await renderPage(OrdersPage()));
    expect(page).toContain("refund refused");
    expect(page).toContain(`Why: ${REASON}`);
    expect(page).toContain("complaints page");
  });

  it("is told to a banned student too, and never to an erased one", async () => {
    for (const [state, times] of [[{ banned: true }, 1], [{ erasedAt: new Date() }, 0]] as const) {
      const { student, refuse } = await askedForRefund();
      await db.user.update({ where: { id: student.id }, data: state });
      expect((await refuse())?.serverError).toBeUndefined();
      await sweepReminders();
      expect(mailsTo(student).filter((m) => m.subject.includes("was refused"))).toHaveLength(times);
    }
  });

  it("finds a place on a later day when the day's share is used up, and is then told once", async () => {
    const { student, refuse } = await askedForRefund();
    const now = new Date();
    const refusals = () => mailsTo(student).filter((m) => m.subject.includes("was refused")).length;
    const fillShare = (at: Date) =>
      db.outboxEmail.createMany({
        data: Array.from({ length: REFUND_DAILY_LIMIT }, () => ({
          kind: "refund-sent",
          aboutId: randomUUID(),
          aboutAt: at,
          userId: student.id,
          subject: "Earlier today",
          text: "",
          dueAt: at,
          usefulUntil: new Date(at.getTime() + HOUR),
          nextAttemptAt: at,
          status: "SENT" as const,
          attempts: 1,
          lastAttemptAt: at,
          sentAt: at,
        })),
      });
    for (const day of [0, 1, 2]) await fillShare(new Date(now.getTime() + day * 24 * HOUR));
    expect((await refuse())?.serverError).toBeUndefined();
    const sweepOnDay = async (day: number, minutes = 5) => {
      await sweepReminders(new Date(now.getTime() + day * 24 * HOUR + minutes * MINUTE));
      return refusals();
    };
    expect(await sweepOnDay(0)).toBe(0);
    // Blocked meanwhile, so this email is all they can read about it.
    await db.user.update({ where: { id: student.id }, data: { banned: true } });
    expect(await sweepOnDay(1)).toBe(0);
    expect(await sweepOnDay(2)).toBe(0);
    expect(await sweepOnDay(3)).toBe(1);
    expect(mailsTo(student).at(-1)!.text).toContain(REASON);
    for (const day of [3, 4, 10, 15]) expect(await sweepOnDay(day, 60)).toBe(1);
  });

  it("is not told again days later when the daily summary left it out as read", async () => {
    const { student, staff, refuse } = await askedForRefund();
    actAs(student);
    await chooseNotice({ kind: "daily-summary", channel: "EMAIL", on: true });
    const [afternoon, ...later] = [at(1, 14), at(2, 8.1), at(2, 15), at(3, 8.1), at(3, 15), at(4, 9)];
    await staffOn(afternoon!, staff);
    expect((await refuse())?.serverError).toBeUndefined();
    await sweepReminders();
    await db.notification.updateMany({ where: { userId: student.id }, data: { readAt: fromNow(MINUTE) } });
    for (const time of later) {
      vi.setSystemTime(time);
      await sweepReminders();
    }
    expect(mailsTo(student).filter((m) => /refused|summary/.test(m.subject))).toEqual([]);
  });

  it("is the only one that can have such a reason", async () => {
    const { refund } = await askedForRefund();
    const wrong = await db.refund
      .update({ where: { id: refund.id }, data: { refusalReason: "Not decided yet." } })
      .catch((err: unknown) => err);
    expect(databaseMessage(wrong)).toContain("refunds_only_a_refusal_has_a_reason");
  });
});

describe("staff", () => {
  it("hear at once of a refund request and of a paid project without a mentor, without a name", async () => {
    const { staff, student } = await askedForRefund();
    const shop = await openShop();
    const buyer = await createUser();
    actAs(buyer);
    expect((await addToCart({ itemType: "PROJECT", projectId: shop.projectId }))?.serverError).toBeUndefined();
    const checkout = await createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode });
    const payment = await db.payment.findFirstOrThrow({ where: { orderId: checkout!.data!.orderId } });
    const paid = fakeProvider.pay(payment.providerOrderRef!);
    await Promise.all([confirmCheckout(paid), confirmCheckout(paid)]);
    const told = await notices(staff);
    expect(told.map((n) => n.title)).toEqual(["A refund request waits for you", "A project needs its first mentor"]);
    for (const person of [student, buyer]) expect(JSON.stringify(told)).not.toContain(person.email);

    const work = await loadStaffWork();
    expect(work.filter((w) => w.count > 0).map((w) => [w.key, w.count, w.fresh])).toEqual([
      ["refunds", 1, 1],
      ["first-mentor", 1, 1],
    ]);
  });

  it("see all that waits, the longest first, and the menu shows the same numbers", async () => {
    const [staff, person] = [await staffMember(), await createUser()];
    await createTenant({ status: "APPLIED" });
    await db.organization.updateMany({ data: { appliedAt: at(-9, 12) } });
    await db.mentorProfile.create({ data: { userId: person.id, headline: "Engineer", appliedAt: at(-3, 12) } });
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id, { status: "DRAFT" });
    await db.product.update({ where: { id: course.id }, data: { status: "IN_REVIEW" } });
    await db.complaint.create({
      data: {
        number: "C-1",
        kind: "OTHER",
        name: "A",
        email: "a@example.test",
        text: "Something is wrong here.",
        createdAt: at(-5, 12),
        acknowledgeBy: at(-4, 12),
        resolveBy: at(20, 12),
      },
    });
    const work = (await loadStaffWork()).filter((w) => w.count > 0);
    expect(work.map((w) => w.key)).toEqual(["organizations", "complaints", "mentors", "courses"]);
    expect(work[1]!.due).toEqual(at(-4, 12));
    expect(Object.fromEntries(menuNumbers(work))).toEqual({
      "/admin": 4,
      "/admin/tenants": 1,
      "/admin/complaints": 1,
      "/admin/mentors": 1,
      "/admin/moderation": 1,
    });
    actAs(staff);
    const page = textOf(await renderPage(AdminDashboardPage()));
    expect(page).toMatch(/Applications of studios.*The longest for 9 days.*Complaints.*past a deadline.*Applications of mentors/);
    expect(page).toContain("Nothing waits here:");
  });

  it("get one notice a day, an email only while it is unread, and nothing when nothing waits", async () => {
    const [reads, busy] = [await staffMember(), await staffMember()];
    expect(await tellStaffWhatWaits(at(1, 5.5))).toEqual({ staffToldWhatWaits: 0 });
    await sweepReminders(at(1, 9.1));
    expect(mail).not.toHaveBeenCalled();

    await createTenant({ status: "APPLIED" });
    const twice = await Promise.all([tellStaffWhatWaits(at(1, 5.5)), tellStaffWhatWaits(at(1, 5.5))]);
    expect(twice.reduce((sum, r) => sum + r.staffToldWhatWaits, 0)).toBe(2);
    // Before nine there is no email yet.
    await sweepReminders(at(1, 8));
    expect(mail).not.toHaveBeenCalled();
    await db.notification.updateMany({ where: { userId: reads.id }, data: { readAt: new Date() } });
    await Promise.all([sweepReminders(at(1, 9.1)), sweepReminders(at(1, 9.1))]);
    await sweepReminders(at(1, 15));
    expect(mail.mock.calls.map(([m]) => m.to)).toEqual([busy.email]);
    expect(mail.mock.calls[0]![0]).toMatchObject({ kind: "staff", action: { url: expect.stringMatching(/\/admin$/) } });
    expect(mail.mock.calls[0]![0].text).toContain("Applications of studios, colleges and companies: 1");
  });
});

describe("a studio", () => {
  const decide = (staff: TestUser, tenantId: string, reason?: string) =>
    runAs(staff, () =>
      reviewTenant({
        tenantId,
        side: "sell",
        ...(reason ? { decision: "SUSPENDED", reason } : { decision: "APPROVED" }),
      }),
    );

  it("hears once that it was refused and why, and later that it was approved", async () => {
    const staff = await staffMember();
    const { tenant, owner } = await createTenant({ status: "APPLIED" });
    const why = "The page of the studio has no contact address.";
    actAs(staff);
    const blank = await reviewTenant({ tenantId: tenant.id, side: "sell", decision: "SUSPENDED", reason: " " });
    expect(blank?.validationErrors).toBeDefined();
    const clicks = await Promise.all([decide(staff, tenant.id, why), decide(staff, tenant.id, why)]);
    expect(clicks.some((c) => !c?.serverError)).toBe(true);
    await sweepReminders();
    await sweepReminders();
    expect(await notices(owner)).toMatchObject([
      { title: `${tenant.displayName} was not approved`, body: expect.stringContaining(why) },
    ]);
    expect(mailsTo(owner)).toMatchObject([{ kind: "application", text: expect.stringContaining(why) }]);
    expect(await db.organizationDecision.findMany()).toMatchObject([
      { kind: "REFUSED", side: "SELL", reason: why, decidedById: staff.id },
    ]);
    actAs(owner);
    expect(textOf(await renderPage(OnboardingPage()))).toContain(`Why: ${why}`);

    await decide(staff, tenant.id);
    await decide(staff, tenant.id);
    await sweepReminders();
    expect((await notices(owner)).map((n) => n.title)).toEqual([
      `${tenant.displayName} was not approved`,
      `${tenant.displayName} is approved`,
    ]);
    expect(mailsTo(owner)).toHaveLength(2);
  });

  it("gets no email about a decision that was changed before it went out", async () => {
    const staff = await staffMember();
    const { tenant, owner } = await createTenant({ status: "APPLIED" });
    await decide(staff, tenant.id, "This was a mistake of ours.");
    await decide(staff, tenant.id);
    await sweepReminders();
    expect(mailsTo(owner).map((m) => m.subject)).toEqual([`Your application: ${tenant.displayName} is approved`]);
  });

  it("is never refused without a reason, whoever writes it", async () => {
    const { tenant, owner } = await createTenant();
    const wrong = await db.organizationDecision
      .create({ data: { organizationId: tenant.id, side: "SELL", kind: "REFUSED", decidedById: owner.id } })
      .catch((err: unknown) => err);
    expect(databaseMessage(wrong)).toContain("organization_decisions_say_why");
  });

  it("hears that its course is on sale", async () => {
    const staff = await staffMember();
    const { tenant, owner } = await createTenant();
    const { course } = await createCourse(tenant.id, { status: "DRAFT" });
    actAs(owner);
    const sent = await submitCourseForReview({ tenantSlug: tenant.slug, courseId: course.id });
    expect(sent?.serverError).toBeUndefined();
    const { updatedAt } = await db.product.findUniqueOrThrow({ where: { id: course.id } });
    const approve = () =>
      runAs(staff, () =>
        reviewCourse({ courseId: course.id, decision: "PUBLISHED", seen: { updatedAt, changedAt: null } }),
      );
    const clicks = await Promise.all([approve(), approve()]);
    expect(clicks.filter((c) => c?.serverError)).toHaveLength(1);
    expect(await notices(owner)).toMatchObject([
      { title: `${course.title} is on sale`, actionUrl: `/studio/${tenant.slug}/courses/${course.id}` },
    ]);
  });
});

describe("somebody who applied to be a mentor", () => {
  it.each([
    ["ACTIVE", "You are approved as a mentor", undefined],
    ["REFUSED", "Your application to be a mentor", "Your profile shows no work that is in use."],
  ] as const)("gets the answer %s in the app and by email, once, with the reason of a refusal", async (decision, subject, reason) => {
    const [staff, person] = [await staffMember(), await createUser()];
    actAs(person);
    await applyAsMentor({ headline: "Backend engineer", bio: "I have built services for more than ten years.", expertiseTags: ["go"], level: "SENIOR" });
    const { id } = await db.mentorProfile.findUniqueOrThrow({ where: { userId: person.id } });
    const vet = () => runAs(staff, () => vetMentor({ mentorProfileId: id, decision, reason }));
    await Promise.all([vet(), vet()]);
    await vet();
    await sweepReminders();
    await sweepReminders();
    expect(mailsTo(person).map((m) => [m.kind, m.subject])).toEqual([["application", subject]]);
    const told = await notices(person);
    expect(told).toHaveLength(1);
    for (const text of [mailsTo(person)[0]!.text, told[0]!.body]) {
      expect(text?.includes("If you don't agree")).toBe(reason !== undefined);
      if (reason) expect(text).toContain(`The reason: ${reason}`);
    }
    // From here on they work here, and are told in the app alone.
    if (decision !== "ACTIVE") return;
    for (const next of ["PAUSED", "SUSPENDED", "ACTIVE"] as const) {
      expect((await runAs(staff, () => vetMentor({ mentorProfileId: id, decision: next })))?.serverError).toBeUndefined();
    }
    await sweepReminders();
    expect(mailsTo(person)).toHaveLength(1);
    expect(await notices(person)).toHaveLength(4);
  });
});

describe("teachers", () => {
  async function taught() {
    const { tenant, owner } = await createTenant();
    const { course, section } = await createCourse(tenant.id);
    const teacher = await createUser();
    await db.membership.create({ data: { organizationId: tenant.id, userId: teacher.id, role: "ORG_INSTRUCTOR" } });
    await db.courseInstructor.create({
      data: { organizationId: tenant.id, courseId: course.id, userId: teacher.id, position: 0 },
    });
    const lesson = await db.lesson.create({
      data: { organizationId: tenant.id, courseId: course.id, sectionId: section.id, type: "ASSIGNMENT", title: "First essay", position: 1 },
    });
    await db.courseAssignment.create({
      data: { organizationId: tenant.id, lessonId: lesson.id, title: "Essay", instructions: "Write", submissionKinds: ["TEXT"] },
    });
    const students = [await createUser(), await createUser()];
    for (const student of students) await enrol(student, course.id);
    const ask = async (student: TestUser) => {
      const asked = await runAs(student, () =>
        createThread({ courseId: course.id, title: "Why is it slow?", body: "The second query takes a minute." }),
      );
      expect(asked?.serverError).toBeUndefined();
      return asked!.data!.threadId;
    };
    const handIn = async (student: TestUser) => {
      const sent = await runAs(student, () =>
        submitAssignment({ courseId: course.id, lessonId: lesson.id, text: "My essay." }),
      );
      expect(sent?.serverError).toBeUndefined();
    };
    return { tenant, owner, course, teacher, students, ask, handIn };
  }

  it("hear at once of a question, and can open and answer it without joining the course", async () => {
    const c = await taught();
    const threadId = await c.ask(c.students[0]!);
    expect(await notices(c.teacher)).toMatchObject([
      { title: `New question in ${c.course.title}`, body: "Why is it slow?" },
    ]);
    // The course names its instructor, so the rest of the team is left alone.
    expect(await notices(c.owner)).toEqual([]);
    const page = () => renderPage(DiscussionPage({ params: Promise.resolve({ courseId: c.course.id, threadId }) }));
    actAs(c.teacher);
    expect(textOf(await page())).toContain("The second query takes a minute.");
    actAs(await createUser());
    await expect(page()).rejects.toThrow("REDIRECT");
  });

  it("hear of homework with one notice until they have read it", async () => {
    const c = await taught();
    await c.handIn(c.students[0]!);
    await c.handIn(c.students[1]!);
    expect((await notices(c.teacher)).map((n) => n.title)).toEqual(["Homework was handed in: First essay"]);
    await db.notification.updateMany({ data: { readAt: new Date() } });
    await c.handIn(c.students[0]!);
    expect(await notices(c.teacher)).toHaveLength(2);
  });

  it("get an email only if they ask for it, one a day for each course", async () => {
    const c = await taught();
    await c.ask(c.students[0]!);
    await c.handIn(c.students[0]!);
    await db.discussionThread.updateMany({ data: { createdAt: at(0, 12) } });
    await db.assignmentSubmission.updateMany({ data: { submittedAt: at(0, 13) } });
    await sweepReminders(at(1, 9.1));
    expect(mail).not.toHaveBeenCalled();
    actAs(c.teacher);
    expect((await chooseNotice({ kind: "teaching", channel: "EMAIL", on: true }))?.serverError).toBeUndefined();
    await sweepReminders(at(1, 9.1));
    await sweepReminders(at(1, 15));
    expect(mail.mock.calls.map(([m]) => [m.to, m.kind])).toEqual([[c.teacher.email, "teaching"]]);
    expect(mail.mock.calls[0]![0].text).toMatch(/without an answer: 1[\s\S]*to grade: 1/);
    // The next day brought nothing new.
    await sweepReminders(at(2, 9.1));
    expect(mail).toHaveBeenCalledTimes(1);
  });
});

describe("a class or call that changes in the next hours", () => {
  async function classIn(ms: number) {
    const { tenant, owner } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const cohort = await createCohort(course);
    const student = await createUser();
    await enrol(student, course.id, { cohortId: cohort.id });
    const session = await db.session.create({
      data: { userId: student.id, token: randomUUID(), expiresAt: fromNow(200 * HOUR), userAgent: "Chrome/130.0" },
    });
    await allowBrowser(
      { userId: student.id, sessionId: session.id },
      {
        endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
        p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString("base64url"),
        auth: randomBytes(16).toString("base64url"),
      },
    );
    const { id } = await db.liveSession.create({
      data: {
        organizationId: tenant.id,
        purpose: "COHORT_CLASS",
        courseId: course.id,
        cohortId: cohort.id,
        title: "Indexes",
        scheduledStartAt: fromNow(ms),
        scheduledEndAt: fromNow(ms + HOUR),
        hostId: owner.id,
        joinUrl: "https://meet.example.test/x",
      },
    });
    actAs(owner);
    const cancelAll = () =>
      cancelCohort({
        tenantSlug: tenant.slug,
        courseId: course.id,
        cohortId: cohort.id,
        reason: "The instructor is ill for some weeks.",
      });
    const planAnother = (scheduledStartAt: Date) =>
      scheduleLiveSession({
        tenantSlug: tenant.slug,
        cohortId: cohort.id,
        title: "Joins",
        scheduledStartAt,
        durationMin: 60,
        joinUrl: "https://meet.google.com/abc-defg-hij",
      });
    return { student, ref: { tenantSlug: tenant.slug, liveSessionId: id }, cancelAll, planAnother };
  }
  /** Until the work after the answer has marked what it sent. */
  const allSent = () =>
    vi.waitFor(async () => {
      expect(await db.outboxEmail.count({ where: { status: "SENT", kind: "class-change" } })).toBeGreaterThan(0);
      expect(await db.browserMessage.count({ where: { status: "SENT" } })).toBeGreaterThan(0);
    });

  it("is told by email and in the browser right away, and the timer finds nothing left", async () => {
    const { student, ref } = await classIn(5 * HOUR);
    expect((await cancelLiveSession(ref))?.serverError).toBeUndefined();
    await allSent();
    expect(mailsTo(student)).toMatchObject([
      { kind: "class-change", subject: "Live class cancelled: Indexes", stop: expect.anything() },
    ]);
    expect(fakePush.sent).toHaveLength(1);
    await Promise.all([sweepReminders(), sweepBrowserMessages()]);
    expect(mailsTo(student)).toHaveLength(1);
    expect(fakePush.sent).toHaveLength(1);
  });

  it("is told when it is moved further away, or its link changes while it is going on", async () => {
    const moved = await classIn(3 * HOUR);
    const to = fromNow(200 * HOUR);
    expect((await rescheduleLiveSession({ ...moved.ref, scheduledStartAt: to }))?.serverError).toBeUndefined();
    await allSent();
    expect(mailsTo(moved.student)[0]!.subject).toBe("Live class moved: Indexes");

    const running = await classIn(-10 * MINUTE);
    const link = "https://meet.google.com/abc-defg-hij";
    expect((await setLiveSessionLink({ ...running.ref, joinUrl: link }))?.serverError).toBeUndefined();
    await vi.waitFor(() => expect(mailsTo(running.student)).toHaveLength(1));
    // The link itself is behind our own page.
    expect(mailsTo(running.student)[0]!.text).not.toContain(link);
    await vi.waitFor(async () =>
      expect(await db.outboxEmail.count({ where: { kind: "class-change", status: "SENT" } })).toBe(2),
    );
  });

  it("is told by email at once when it is newly planned, but not when it is days away", async () => {
    const { student, planAnother } = await classIn(200 * HOUR);
    expect((await planAnother(fromNow(100 * HOUR)))?.serverError).toBeUndefined();
    expect(await db.outboxEmail.count()).toBe(0);
    expect((await planAnother(fromNow(8 * HOUR)))?.serverError).toBeUndefined();
    await vi.waitFor(async () => expect(await db.outboxEmail.count({ where: { status: "SENT" } })).toBe(1));
    expect(mailsTo(student)).toMatchObject([{ kind: "class-change", subject: "Live class scheduled: Joins" }]);
    expect(await notices(student)).toHaveLength(2);
    await sweepReminders();
    expect(mailsTo(student)).toHaveLength(1);
  });

  it("waits for the timer when it is days away, and then only in the browser", async () => {
    const { student, ref } = await classIn(100 * HOUR);
    expect((await cancelLiveSession(ref))?.serverError).toBeUndefined();
    expect(await db.outboxEmail.count()).toBe(0);
    expect(await db.browserMessage.count({ where: { status: "PENDING" } })).toBe(1);
    await sweepBrowserMessages();
    await sweepReminders();
    expect(fakePush.sent).toHaveLength(1);
    expect(mailsTo(student)).toEqual([]);
  });

  it("does not send an email that a newer change has made wrong", async () => {
    const { student, ref } = await classIn(6 * HOUR);
    mail.mockRejectedValueOnce(new Error("timed out"));
    await rescheduleLiveSession({ ...ref, scheduledStartAt: fromNow(8 * HOUR) });
    await vi.waitFor(async () => expect(await db.outboxEmail.count({ where: { attempts: 1 } })).toBe(1));
    await cancelLiveSession(ref);
    await allSent();
    await sweepReminders(fromNow(HOUR));
    const [first, ...rest] = mailsTo(student).map((m) => m.subject);
    expect(first).toContain("moved");
    expect(rest).toEqual(["Live class cancelled: Indexes"]);
  });

  it("keeps the quiet hours when the morning is early enough", async () => {
    const { student, ref } = await classIn(48 * HOUR);
    await setQuietHours(student.id, { from: 1_320, until: 480 });
    // Before the clock moves, because `at` counts from today.
    const [night, morning, scheduledStartAt, scheduledEndAt] = [at(1, 23), at(2, 8), at(2, 16), at(2, 17)];
    await db.liveSession.update({ where: { id: ref.liveSessionId }, data: { scheduledStartAt, scheduledEndAt } });
    vi.useFakeTimers({ toFake: ["Date"], now: night });
    await cancelLiveSession(ref);
    await vi.waitFor(async () =>
      expect(await db.outboxEmail.count({ where: { nextAttemptAt: { gt: new Date() } } })).toBe(1),
    );
    expect(mail).not.toHaveBeenCalled();
    vi.setSystemTime(morning);
    await sweepReminders();
    expect(mailsTo(student)).toHaveLength(1);
  });

  /** At eleven in the evening, for a student who wants no messages until eight. */
  async function lateInTheEvening(classStarts: (night: Date) => Date) {
    const night = at(1, 23);
    const c = await classIn(48 * HOUR);
    await setQuietHours(c.student.id, { from: 1_320, until: 480 });
    const scheduledStartAt = classStarts(night);
    await db.liveSession.update({
      where: { id: c.ref.liveSessionId },
      data: { scheduledStartAt, scheduledEndAt: new Date(scheduledStartAt.getTime() + HOUR) },
    });
    vi.useFakeTimers({ toFake: ["Date"], now: night });
    const sweepAt = async (hoursLater: number) => {
      vi.setSystemTime(new Date(night.getTime() + hoursLater * HOUR));
      await sweepReminders();
      await sweepBrowserMessages();
      return [mailsTo(c.student).length, fakePush.sent.length];
    };
    return { ...c, sweepAt };
  }

  it.each([
    ["at once when the next class is at 08:15", 9.25, [1, 1]],
    ["in the morning when the next class is in a week", 7 * 24, [0, 0]],
  ])("and a whole cohort is cancelled: told %s", async (_, hours, tonight) => {
    const c = await lateInTheEvening((night) => new Date(night.getTime() + hours * HOUR));
    expect((await c.cancelAll())?.serverError).toBeUndefined();
    expect(await c.sweepAt(0.1)).toEqual(tonight);
    expect(await c.sweepAt(9)).toEqual([1, 1]);
    expect(await c.sweepAt(33)).toEqual([1, 1]);
    expect(mailsTo(c.student)[0]!.kind).toBe("cohort-change");
  });

  it("and who found no place in the day's share hears of the cancelled cohort the next day", async () => {
    const c = await lateInTheEvening((night) => new Date(night.getTime() + 9.25 * HOUR));
    const now = new Date();
    await db.outboxEmail.createMany({
      data: Array.from({ length: COHORT_DAILY_LIMIT }, () => ({
        kind: "cohort-moved",
        aboutId: randomUUID(),
        aboutAt: now,
        userId: c.student.id,
        subject: "Earlier today",
        text: "",
        dueAt: now,
        usefulUntil: new Date(now.getTime() + HOUR),
        nextAttemptAt: now,
        status: "SENT" as const,
        attempts: 1,
        lastAttemptAt: now,
        sentAt: now,
      })),
    });
    expect((await c.cancelAll())?.serverError).toBeUndefined();
    // The class would have begun at 08:15, so the first day's email is over by nine.
    expect((await c.sweepAt(0.1))[0]).toBe(0);
    expect((await c.sweepAt(10))[0]).toBe(0);
    // The second day begins at eleven in the evening, and nothing is near any more.
    expect((await c.sweepAt(24.1))[0]).toBe(0);
    expect((await c.sweepAt(33.1))[0]).toBe(1);
  });

  it("is a kickoff too", async () => {
    const ctx = await boughtProject({
      run: { status: "IN_PROGRESS", startedAt: new Date(), mentorKickoffAt: fromNow(2 * HOUR) },
    });
    await db.mentorAssignment.update({
      where: { id: ctx.assignment.id },
      data: { kickoffUrl: "https://meet.google.com/old-link-abc" },
    });
    actAs(ctx.mentor);
    const joinUrl = "https://meet.google.com/new-link-abc";
    expect((await setKickoffLink({ projectRunId: ctx.projectRun.id, joinUrl }))?.serverError).toBeUndefined();
    await vi.waitFor(async () => expect(await db.outboxEmail.count({ where: { status: "SENT" } })).toBe(1));
    expect(mailsTo(ctx.learner).map((m) => m.subject)).toEqual(["Your kickoff has a new meeting link"]);
  });
});
