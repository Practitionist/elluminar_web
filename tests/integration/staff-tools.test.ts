import { beforeEach, describe, expect, it, vi } from "vitest";

import { restoreCertificate, revokeCertificate } from "@/actions/certificates";
import { createCheckout } from "@/actions/checkout";
import { changePlatformCoupon, changeTenantCoupon, stopPlatformCoupon, stopTenantCoupon } from "@/actions/coupons";
import { grantReviewRound, setMentorTerms, vetMentor } from "@/actions/mentor";
import { closePaymentMessage, retryPaymentMessage } from "@/actions/payment-messages";
import AdminAccountsPage from "@/app/(admin)/admin/accounts/page";
import AdminCouponsPage from "@/app/(admin)/admin/coupons/page";
import AdminMentorsPage from "@/app/(admin)/admin/mentors/page";
import AdminOrdersPage from "@/app/(admin)/admin/orders/page";
import AdminPaymentMessagesPage from "@/app/(admin)/admin/payment-messages/page";
import MentorPage from "@/app/(mentor)/mentor/page";
import VerifyCodePage from "@/app/(marketing)/verify/[code]/page";
import { MAX_EVENT_ATTEMPTS } from "@/lib/commerce/event-retry";
import { finalizeRefund } from "@/lib/commerce/refunds";
import { emptyOldPaymentMessages } from "@/lib/commerce/payment-messages";
import { retryFailedRazorpayEvents } from "@/lib/commerce/razorpay-events";
import { issueProjectCredential, reissueCourseCredentialAfterRepurchase } from "@/lib/credentials/issue";
import { REFUND_REVOKE_REASON } from "@/lib/credentials/revoke";
import { issueMissingProjectCredentials } from "@/lib/credentials/retry";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { recomputeProgramProgress } from "@/lib/enterprise/program-progress";
import { loadOwedReviews } from "@/lib/learning/due-dates";
import { mentorBlocker } from "@/lib/learning/mentor-assignments";
import { requireMentorOfRun } from "@/lib/learning/run-guards";
import { loadOwnPortfolio } from "@/lib/portfolio/own";
import { loadStaffWork, menuNumbers } from "@/lib/staff-work";
import { RETENTION } from "@/lib/retention";
import { loadProductReviews } from "@/lib/reviews/public";

import { renderPage, textOf } from "../support/render";
import { buy, deliverWebhook, startCheckout } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import {
  createCohort,
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  enrol,
  platformShop,
  setCartToCourses,
  TEST_SETTINGS,
  type TestUser,
} from "./support/fixtures";
import { someoneWaits } from "./support/overlap";
import { actAs, runAs } from "./support/session";

/** What staff can do by themselves since issue #165: find a person, take a certificate back, stop a coupon, look after mentors, settle a failed payment message. */

const DAY = 86_400_000;
const mail = vi.mocked(sendEmail);
let admin: TestUser;

beforeEach(async () => {
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
  admin = await createUser({ role: "admin" });
});

const query = <T extends object>(params: T) => ({ searchParams: Promise.resolve(params) });
const read = async (page: Promise<React.ReactNode>) => textOf(await renderPage(await page));
const errorOf = async (result: Promise<{ serverError?: string } | undefined>) => (await result)?.serverError;
const audits = (action: string) =>
  db.auditLog.findMany({ where: { action }, include: { changes: true }, orderBy: { createdAt: "asc" } });

async function graduate() {
  const { tenant } = await createTenant();
  const learner = await createUser();
  const ctx = await createProjectRun({ organizationId: tenant.id, learnerId: learner.id, run: { status: "PASSED" } });
  const credential = (await issueProjectCredential(ctx.projectRun.id))!;
  return { ...ctx, tenant, learner, credential };
}

describe("finding a person", () => {
  const look = (q: string, as = admin) => {
    actAs(as);
    return read(AdminAccountsPage(query({ q })));
  };

  it("by email, id, order number and certificate code; every look is recorded, a miss is not", async () => {
    const { learner, credential, project } = await graduate();
    const { course } = await createCourse((await createTenant()).tenant.id);
    const { orderId } = await buy(learner, [course.id]);
    const { orderNo } = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    const stranger = await createUser();

    for (const q of [learner.email, learner.id, `#${orderNo}`, credential.verificationCode.toLowerCase()]) {
      const text = await look(q);
      expect(text, q).toContain(learner.email);
      expect(text).toContain(`#${orderNo}`);
      expect(text).toContain(course.title);
      expect(text).toContain(project.title);
      expect(text).toContain(credential.verificationCode);
      expect(text).not.toContain(stranger.email);
    }
    const looks = await audits("user.viewed");
    expect(looks.map((l) => [l.actorId, l.entityId, l.changes[0]!.after])).toEqual(
      ["email", "id", "order", "certificate"].map((by) => [admin.id, learner.id, by]),
    );
    expect(await look("999999")).toContain("no such account");
    expect(await audits("user.viewed")).toHaveLength(4);
  });

  it("shows the number of a complaint and never its text, and is for an admin only", async () => {
    const learner = await createUser();
    await db.complaint.create({
      data: {
        number: "C-TEST-1", kind: "OTHER", name: learner.name, email: learner.email, text: "My secret trouble",
        acknowledgeBy: new Date(), resolveBy: new Date(),
      },
    });
    const text = await look(learner.email);
    expect(text).toContain("C-TEST-1");
    expect(text).toContain("without signing in");
    expect(text).not.toContain("secret trouble");
    await expect(look(learner.email, learner)).rejects.toThrow("REDIRECT:/");
    expect(await audits("user.viewed")).toHaveLength(1);
  });

  it("shows a cancelled cohort and why a refund was refused", async () => {
    const { course } = await createCourse((await createTenant()).tenant.id);
    const learner = await createUser();
    const cohort = await createCohort(course);
    await enrol(learner, course.id, { cohortId: cohort.id });
    await db.cohort.update({
      where: { id: cohort.id },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: "The teacher is ill." },
    });
    const { orderId } = await buy(learner, [(await createCourse(course.organizationId)).course.id]);
    const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
    await db.refund.create({
      data: {
        paymentId: payment.id, amountMinor: payment.amountMinor, reason: "WITHIN_WINDOW", status: "REJECTED", decidedAt: new Date(),
        refusalReason: "More than 30% was done.", orderItemId: (await db.orderItem.findFirstOrThrow({ where: { orderId } })).id,
      },
    });
    const text = await look(learner.id);
    expect(text).toContain(`${cohort.name}`);
    expect(text).toContain("The cohort was cancelled: The teacher is ill.");
    expect(text).toContain("What the person reads: More than 30% was done.");
  });

  it("the orders page finds any order by its number", async () => {
    const { course } = await createCourse((await createTenant()).tenant.id);
    const [first, second] = [await createUser(), await createUser()];
    const orders = [await buy(first, [course.id]), await buy(second, [course.id])];
    const { orderNo } = await db.order.findUniqueOrThrow({ where: { id: orders[0]!.orderId } });
    actAs(admin);
    const text = await read(AdminOrdersPage(query({ q: `#${orderNo}` })));
    expect(text).toContain(first.email);
    expect(text).not.toContain(second.email);
    expect(await read(AdminOrdersPage(query({ q: "abc" })))).toContain("no order with this number");
  });
});

describe("taking a certificate back", () => {
  const take = (credentialId: string, as = admin) =>
    runAs(as, () => revokeCertificate({ credentialId, reason: "PLAGIARISM", note: "Step 1 is a public repository" }));
  const giveBack = (credentialId: string, as = admin) => runAs(as, () => restoreCertificate({ credentialId }));
  const WORDS = "The work, or a large part of it, was copied from somebody else. Step 1 is a public repository.";
  const publicPage = async (code: string) => {
    actAs(null);
    return read(VerifyCodePage({ params: Promise.resolve({ code }) }));
  };

  it("tells the person why, and everybody else only that it is revoked; giving it back undoes all of it", async () => {
    const { learner, credential, project, projectRun, tenant } = await graduate();
    const product = { id: project.id, organizationId: tenant.id };
    // The fixture writes no marking, so the review is written directly.
    await db.productReview.create({
      data: {
        productId: project.id, userId: learner.id, projectRunId: projectRun.id,
        source: "FREE", stars: 5, body: "The steps build on each other well.", saysPassed: true, status: "PUBLISHED",
      },
    });
    const saysPassed = async () => (await loadProductReviews(product)).reviews.map((r) => r.passed);
    const shown = async () => (await loadOwnPortfolio(learner.id)).credentials.length;
    expect([await saysPassed(), await shown()]).toEqual([[true], 1]);

    expect((await take(credential.id))?.data).toEqual({ mailed: true });
    expect(await db.credential.findUniqueOrThrow({ where: { id: credential.id } })).toMatchObject({ revokeReason: WORDS });
    const page = await publicPage(credential.verificationCode);
    expect(page).toContain("Credential revoked");
    expect(page).not.toMatch(/copied|repository|refunded/);
    expect([await saysPassed(), await shown()]).toEqual([[false], 0]);
    const notice = await db.notification.findFirstOrThrow({ where: { userId: learner.id, title: { contains: "took a certificate back" } } });
    expect(notice.body).toContain(WORDS);
    expect(notice.body).toContain("complaints page");
    expect(mail.mock.calls.at(-1)![0]).toMatchObject({ kind: "case", to: learner.email, text: expect.stringContaining(WORDS) });
    const [row] = await audits("credential.revoked");
    expect(row).toMatchObject({ actorId: admin.id, entityId: credential.id, changes: [{ field: "reason", after: "PLAGIARISM" }] });
    // Nothing issues a new one.
    await issueMissingProjectCredentials();
    expect(await issueProjectCredential(projectRun.id)).toBeNull();
    expect(await errorOf(take(credential.id))).toMatch(/revoked already/);

    expect((await giveBack(credential.id))?.data).toEqual({ refunded: false, mailed: true });
    expect(await publicPage(credential.verificationCode)).toContain("Valid credential");
    expect([await saysPassed(), await shown()]).toEqual([[true], 1]);
    expect(await errorOf(giveBack(credential.id))).toMatch(/can't be given back/);
  });

  it("is for an admin, never about their own, and two at once are one", async () => {
    const { learner, credential } = await graduate();
    expect(await errorOf(take(credential.id, learner))).toMatch(/Admin access/);
    expect(await errorOf(giveBack(credential.id, learner))).toMatch(/Admin access/);
    const own = await db.credential.create({
      data: { userId: admin.id, kind: "PROJECT", verificationCode: "OWNN-OWNN-OWNN", holderName: "A", title: "T", issuerName: "I",
        projectRunId: (await createProjectRun({ organizationId: (await createTenant()).tenant.id, learnerId: admin.id, run: { status: "PASSED" } })).projectRun.id },
    });
    expect(await errorOf(take(own.id))).toMatch(/your own/);
    const both = await Promise.all([take(credential.id), take(credential.id)]);
    expect(both.filter((r) => r?.data)).toHaveLength(1);
    expect(await audits("credential.revoked")).toHaveLength(1);
  });

  it("work whose certificate was taken back completes no programme, until it is given back", async () => {
    const shop = await platformShop();
    const college = (await createTenant({ type: "COLLEGE" })).tenant;
    const learner = await createUser();
    const program = await db.program.create({ data: { organizationId: college.id, title: "Programme", slug: "programme" } });
    const group = await db.programGroup.create({
      data: { organizationId: college.id, programId: program.id, name: "C1", status: "OPEN" },
    });
    const enrolled = await db.programEnrollment.create({
      data: { organizationId: college.id, programGroupId: group.id, userId: learner.id },
    });
    const { project, projectRun } = await createProjectRun({
      organizationId: shop.id,
      learnerId: learner.id,
      run: { status: "PASSED", source: "PROGRAM", programEnrollmentId: enrolled.id },
    });
    await db.programItem.create({ data: { organizationId: college.id, programId: program.id, position: 0, productType: "PROJECT", productId: project.id } });
    const credential = (await issueProjectCredential(projectRun.id))!;
    expect((await take(credential.id))?.serverError).toBeUndefined();
    expect(await recomputeProgramProgress(enrolled.id)).toEqual({ completed: false });
    const certificates = () => db.credential.count({ where: { kind: "PROGRAM", userId: learner.id } });
    expect(await certificates()).toBe(0);
    expect((await giveBack(credential.id))?.serverError).toBeUndefined();
    expect(await certificates()).toBe(1);
  });

  it("one whose purchase was refunded meanwhile stays revoked, for the refund only", async () => {
    const { course } = await createCourse((await createTenant()).tenant.id);
    const learner = await createUser();
    const { orderId } = await buy(learner, [course.id]);
    const enrollment = await db.enrollment.update({
      where: { id: (await db.enrollment.findFirstOrThrow({ where: { userId: learner.id } })).id },
      data: { completedAt: new Date() },
    });
    const credential = await db.credential.create({
      data: {
        userId: learner.id, kind: "COURSE", courseId: course.id, enrollmentId: enrollment.id, verificationCode: "CRSE-CRSE-CRSE",
        holderName: learner.name, title: course.title, issuerName: "I",
      },
    });
    await take(credential.id);
    const item = await db.orderItem.findFirstOrThrow({ where: { orderId } });
    const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
    const refund = await db.refund.create({
      data: { paymentId: payment.id, orderItemId: item.id, amountMinor: item.totalMinor, reason: "GOODWILL", status: "PROCESSING", decidedAt: new Date() },
    });
    await finalizeRefund(refund.id, { providerRefundRef: "rfnd_1" });
    // The refund left the reason of staff alone, and a new purchase would bring nothing back.
    expect((await db.credential.findUniqueOrThrow({ where: { id: credential.id } })).revokeReason).toBe(WORDS);
    expect(await reissueCourseCredentialAfterRepurchase(enrollment.id)).toBeNull();

    expect((await giveBack(credential.id))?.data).toEqual({ refunded: true, mailed: true });
    expect(await db.credential.findUniqueOrThrow({ where: { id: credential.id } })).toMatchObject({
      revokedAt: expect.any(Date),
      revokeReason: REFUND_REVOKE_REASON,
    });
  });
});

describe("a coupon", () => {
  const coupon = (data: { code: string; organizationId?: string; maxRedemptions?: number }) =>
    db.coupon.create({ data: { name: "Test", discountType: "PERCENT", percentBps: 5_000, ...data } });
  const checkout = (user: TestUser, couponCode: string) =>
    runAs(user, () => createCheckout({ couponCode, billingStateCode: TEST_SETTINGS.sellerStateCode }));

  it("that was stopped helps nobody any more; an open checkout is still honoured at its price", async () => {
    const { course } = await createCourse((await createTenant()).tenant.id);
    const [early, late] = [await createUser(), await createUser()];
    for (const user of [early, late]) await setCartToCourses(user.id, [course.id]);
    const { id } = await coupon({ code: "HALF" });
    const orderId = (await checkout(early, "HALF"))!.data!.orderId;

    actAs(admin);
    expect(await errorOf(stopPlatformCoupon({ couponId: id }))).toBeUndefined();
    expect(await errorOf(stopPlatformCoupon({ couponId: id }))).toMatch(/stopped or changed/);
    for (const user of [early, late]) expect(await errorOf(checkout(user, "HALF"))).toContain("Remove it to continue");

    const { providerOrderRef } = await db.payment.findFirstOrThrow({ where: { orderId } });
    fakeProvider.pay(providerOrderRef!);
    expect((await deliverWebhook(fakeProvider.orderPaidEvent(providerOrderRef!), "evt_half")).status).toBe(200);
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({ status: "PAID", couponId: id });
    expect(await audits("coupon.stopped")).toHaveLength(1);
  });

  it("stopped while somebody is at the checkout is refused there", async () => {
    const { course } = await createCourse((await createTenant()).tenant.id);
    const buyer = await createUser();
    await setCartToCourses(buyer.id, [course.id]);
    const { id } = await coupon({ code: "RACE" });
    // The cart is priced with the coupon, then the checkout waits for the coupon's row, which the stop holds.
    let waiting!: ReturnType<typeof checkout>;
    await db.$transaction(async (tx) => {
      await tx.coupon.update({ where: { id }, data: { active: false } });
      waiting = checkout(buyer, "RACE");
      await someoneWaits();
    });
    const result = await waiting;
    expect(result?.serverError).toContain("doesn't work any more");
    expect(await db.order.count({ where: { userId: buyer.id } })).toBe(0);
  });

  it("gets another end and number of uses, only as the person saw it, and nothing else", async () => {
    const { id } = await coupon({ code: "LIMITS" });
    const seen = { endsAt: null, maxRedemptions: null };
    const limits = { endsAt: new Date(Date.now() + 5 * DAY), maxRedemptions: 3 };
    actAs(admin);
    expect(await errorOf(changePlatformCoupon({ couponId: id, seen, limits }))).toBeUndefined();
    expect(await db.coupon.findUniqueOrThrow({ where: { id } })).toMatchObject({ ...limits, percentBps: 5_000, active: true });
    expect(await errorOf(changePlatformCoupon({ couponId: id, seen, limits }))).toMatch(/stopped or changed/);
    const past = { ...limits, endsAt: new Date(Date.now() - DAY) };
    expect(await errorOf(changePlatformCoupon({ couponId: id, seen: limits, limits: past }))).toMatch(/still to come/);
    expect((await audits("coupon.limits_changed"))[0]!.changes.map((c) => c.field).sort()).toEqual(["endsAt", "maxRedemptions"]);
    expect(await read(AdminCouponsPage())).toContain("Stop it");
  });

  it("of a studio is stopped by that studio alone", async () => {
    const [mine, theirs] = [await createTenant(), await createTenant()];
    const { id } = await coupon({ code: "MINE", organizationId: mine.tenant.id });
    const platform = await coupon({ code: "PLATFORM" });
    const seen = { endsAt: null, maxRedemptions: null };
    const as = (who: typeof mine, couponId: string) =>
      runAs(who.owner, () => stopTenantCoupon({ tenantSlug: who.tenant.slug, couponId }));
    expect(await errorOf(as(theirs, id))).toMatch(/stopped or changed/);
    expect(await errorOf(as(mine, platform.id))).toMatch(/stopped or changed/);
    expect(
      await errorOf(
        runAs(theirs.owner, () =>
          changeTenantCoupon({ tenantSlug: theirs.tenant.slug, couponId: id, seen, limits: { ...seen, maxRedemptions: 1 } }),
        ),
      ),
    ).toMatch(/stopped or changed/);
    expect(await errorOf(runAs(mine.owner, () => stopPlatformCoupon({ couponId: platform.id })))).toMatch(/Admin access/);
    expect(await db.coupon.count({ where: { active: true } })).toBe(2);
    expect(await errorOf(as(mine, id))).toBeUndefined();
    expect((await audits("coupon.stopped"))[0]).toMatchObject({ organizationId: mine.tenant.id, actorKind: "USER" });
  });
});

describe("looking after mentors", () => {
  const decide = (mentorProfileId: string, decision: Parameters<typeof vetMentor>[0]["decision"], reason?: string) =>
    runAs(admin, () => vetMentor({ mentorProfileId, decision, reason }));
  const statusOf = async (id: string) => (await db.mentorProfile.findUniqueOrThrow({ where: { id } })).status;
  const running = async () => {
    const { tenant } = await createTenant();
    return createProjectRun({ organizationId: tenant.id, learnerId: (await createUser()).id, run: { status: "IN_REVIEW" } });
  };

  it("a paused mentor keeps their students and their work, and gets no new ones", async () => {
    const { profile, mentor, projectRun, assignment } = await running();
    await db.projectReview.create({
      data: { projectRunId: projectRun.id, kind: "MENTOR_CHECKPOINT", reviewerId: mentor.id, mentorAssignmentId: assignment.id, dueAt: new Date() },
    });
    expect(await errorOf(decide(profile.id, "PAUSED"))).toBeUndefined();
    expect(await db.mentorAssignment.count({ where: { mentorProfileId: profile.id, unassignedAt: null } })).toBe(1);
    await expect(db.$transaction((tx) => requireMentorOfRun(tx, mentor.id, projectRun.id))).resolves.toBeTruthy();
    expect(await loadOwedReviews(new Date(), { mentorUserId: mentor.id })).toHaveLength(1);
    const paused = await db.mentorProfile.findUniqueOrThrow({ where: { id: profile.id }, include: { user: true } });
    expect(mentorBlocker({ mentor: paused, activeRuns: 0, run: { userId: "x", requestedMentorLevel: null } })).toBe("Mentor not available.");
    actAs(mentor);
    const desk = await read(MentorPage());
    expect(desk).toContain("You are paused.");
    expect(desk).toContain("Reviews waiting on you");
    expect(await errorOf(decide(profile.id, "ACTIVE"))).toBeUndefined();
    expect(await statusOf(profile.id)).toBe("ACTIVE");
  });

  it("a paused mentor keeps a project that is opened again", async () => {
    const { tenant } = await createTenant();
    const ctx = await createProjectRun({ organizationId: tenant.id, learnerId: (await createUser()).id, run: { status: "FAILED" } });
    await decide(ctx.profile.id, "PAUSED");
    const result = await runAs(admin, () => grantReviewRound({ projectRunId: ctx.projectRun.id, extraReviews: 0, reopen: true }));
    expect(result?.serverError).toBeUndefined();
    expect(await db.mentorAssignment.count({ where: { projectRunId: ctx.projectRun.id, unassignedAt: null } })).toBe(1);
  });

  it("a refusal needs a reason, the applicant reads it, and it can be looked at again", async () => {
    const applicant = await createUser();
    const { id } = await db.mentorProfile.create({ data: { userId: applicant.id, headline: "Backend engineer" } });
    expect(await decide(id, "REFUSED")).toHaveProperty("validationErrors");
    await expect(db.mentorProfile.update({ where: { id }, data: { status: "REFUSED" } })).rejects.toThrow();
    expect(await errorOf(decide(id, "REFUSED", "We need more years of work"))).toBeUndefined();
    actAs(applicant);
    const desk = await read(MentorPage());
    expect(desk).toContain("Not approved");
    expect(desk).toContain("The reason: We need more years of work. If you don't agree");
    expect((await db.notification.findFirstOrThrow({ where: { userId: applicant.id } })).body).toContain("more years of work.");
    // The words are not in the log that nobody can erase.
    expect(JSON.stringify(await audits("mentor.vetted"))).not.toContain("more years");

    expect(await errorOf(decide(id, "ACTIVE"))).toMatch(/doesn't fit/);
    expect(await errorOf(decide(id, "IN_REVIEW"))).toBeUndefined();
    expect(await db.mentorProfile.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "IN_REVIEW", decisionReason: null });
    expect(await errorOf(decide(id, "ACTIVE"))).toBeUndefined();
  });

  it("level and limit change, not below what a student paid for, and the agreed fees stay", async () => {
    const { profile, projectRun, assignment } = await running();
    await db.mentorProfile.update({ where: { id: profile.id }, data: { level: "SENIOR" } });
    await db.projectRun.update({ where: { id: projectRun.id }, data: { requestedMentorLevel: "SENIOR" } });
    const seen = { level: "SENIOR" as const, maxActiveRuns: 5 };
    const set = (level: "ASSOCIATE" | "SENIOR" | "PRINCIPAL", maxActiveRuns: number) =>
      runAs(admin, () => setMentorTerms({ mentorProfileId: profile.id, level, maxActiveRuns, seen }));
    expect(await errorOf(set("ASSOCIATE", 5))).toMatch(/paid for a mentor of a higher level/);
    expect(await errorOf(set("PRINCIPAL", 2))).toBeUndefined();
    expect(await errorOf(set("PRINCIPAL", 3))).toMatch(/changed meanwhile/);
    expect(await db.mentorProfile.findUniqueOrThrow({ where: { id: profile.id } })).toMatchObject({ level: "PRINCIPAL", maxActiveRuns: 2 });
    const { finalFeeMinor } = await db.mentorAssignment.findUniqueOrThrow({ where: { id: assignment.id } });
    expect(finalFeeMinor).toBe(assignment.finalFeeMinor);
    expect(await audits("mentor.terms_changed")).toHaveLength(1);
  });

  it("nobody decides about themselves, and only an admin decides", async () => {
    const own = await db.mentorProfile.create({ data: { userId: admin.id, headline: "Staff" } });
    const seen = { level: "ASSOCIATE" as const, maxActiveRuns: 5 };
    expect(await errorOf(decide(own.id, "ACTIVE"))).toMatch(/Somebody else/);
    const terms = { mentorProfileId: own.id, level: "SENIOR" as const, maxActiveRuns: 9, seen };
    expect(await errorOf(runAs(admin, () => setMentorTerms(terms)))).toMatch(/Somebody else/);
    const person = await createUser();
    expect(await errorOf(runAs(person, () => setMentorTerms(terms)))).toMatch(/Admin access/);
    expect(await errorOf(runAs(person, () => vetMentor({ mentorProfileId: own.id, decision: "ACTIVE" })))).toMatch(/Admin access/);
    expect(await statusOf(own.id)).toBe("APPLIED");
  });

  it("the page lists everybody by state and finds one by name", async () => {
    const [one, two] = [await running(), await running()];
    await decide(two.profile.id, "PAUSED");
    actAs(admin);
    const paused = await read(AdminMentorsPage(query({ state: "paused" })));
    expect(paused).toContain(two.mentor.email);
    expect(paused).not.toContain(one.mentor.email);
    const found = await read(AdminMentorsPage(query({ q: one.mentor.email.toUpperCase() })));
    expect(found).toContain(one.mentor.email);
    expect(found).not.toContain(two.mentor.email);
    actAs(one.mentor);
    await expect(read(AdminMentorsPage(query({})))).rejects.toThrow("REDIRECT:/");
  });
});

describe("a payment message that failed for good", () => {
  const message = (eventRef: string) =>
    db.webhookEvent.findUniqueOrThrow({ where: { provider_eventRef: { provider: "RAZORPAY", eventRef } } });
  /** A paid order whose message used every try. */
  async function stuck() {
    const { course } = await createCourse((await createTenant()).tenant.id);
    const buyer = await createUser();
    const { orderId, providerOrderRef } = await startCheckout(buyer, [course.id]);
    fakeProvider.pay(providerOrderRef);
    const event = await db.webhookEvent.create({
      data: {
        provider: "RAZORPAY", mode: "TEST", eventRef: "evt_stuck", eventType: "order.paid", signatureValid: true,
        rawBody: JSON.stringify(fakeProvider.orderPaidEvent(providerOrderRef)), status: "FAILED", attempts: MAX_EVENT_ATTEMPTS,
        error: `Database was away for ${buyer.email}`,
      },
    });
    return { buyer, orderId, event };
  }
  const retry = (eventId: string, as = admin) => runAs(as, () => retryPaymentMessage({ eventId }));
  const close = (eventId: string, attempts: number, as = admin) =>
    runAs(as, () => closePaymentMessage({ eventId, attempts, note: "Settled by hand in the dashboard" }));

  it("is listed without personal data, and goes through the usual handler once when tried again", async () => {
    const { buyer, orderId, event } = await stuck();
    await retryFailedRazorpayEvents(new Date(Date.now() + 9 * DAY));
    expect((await message("evt_stuck")).status).toBe("FAILED");
    actAs(admin);
    const text = await read(AdminPaymentMessagesPage());
    expect(text).toContain("An order was paid");
    expect(text).toContain("Database was away");
    expect(text).not.toContain(buyer.email);
    const work = (await loadStaffWork()).filter((w) => w.count > 0);
    expect(menuNumbers(work).get("/admin/payment-messages")).toBe(1);

    const both = await Promise.all([retry(event.id), retry(event.id)]);
    expect(both.map((r) => r?.data?.outcome).filter(Boolean)).toEqual(["recovered"]);
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("PAID");
    expect(await message("evt_stuck")).toMatchObject({ status: "PROCESSED", attempts: MAX_EVENT_ATTEMPTS + 1 });
    expect(await audits("payment_message.retried")).toHaveLength(1);
    expect(await errorOf(retry(event.id))).toMatch(/not waiting any more/);
  });

  it("whose amount is wrong fails again: staff can't book it by trying", async () => {
    const { orderId, event } = await stuck();
    const body = JSON.parse(event.rawBody) as { payload: { order: { entity: { amount_paid: number } } } };
    body.payload.order.entity.amount_paid += 1;
    await db.webhookEvent.update({ where: { id: event.id }, data: { rawBody: JSON.stringify(body) } });
    expect((await retry(event.id))?.data).toEqual({ outcome: "still-failing" });
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("PENDING_PAYMENT");
    expect((await message("evt_stuck")).error).toMatch(/^PERMANENT: /);
  });

  it("that was closed counts as handled, and the timer empties its text after its time", async () => {
    const { event } = await stuck();
    expect(await errorOf(close(event.id, 3))).toMatch(/not waiting any more/);
    expect(await errorOf(close(event.id, MAX_EVENT_ATTEMPTS))).toBeUndefined();
    expect(await message("evt_stuck")).toMatchObject({ status: "SKIPPED", error: "Closed by our team: Settled by hand in the dashboard" });
    expect(JSON.stringify(await audits("payment_message.closed"))).not.toContain("by hand");
    expect(await errorOf(retry(event.id))).toMatch(/not waiting any more/);
    await emptyOldPaymentMessages();
    expect((await message("evt_stuck")).rawBody).not.toBe("");
    await emptyOldPaymentMessages(new Date(Date.now() + (RETENTION.paymentMessages.days + 1) * DAY));
    expect((await message("evt_stuck")).rawBody).toBe("");
  });

  it("is for an admin only, and one that will be tried again by itself is not in the list", async () => {
    const { buyer, event } = await stuck();
    expect(await errorOf(retry(event.id, buyer))).toMatch(/Admin access/);
    expect(await errorOf(close(event.id, MAX_EVENT_ATTEMPTS, buyer))).toMatch(/Admin access/);
    await db.webhookEvent.update({ where: { id: event.id }, data: { attempts: 3 } });
    expect(await errorOf(close(event.id, 3))).toMatch(/not waiting any more/);
    actAs(admin);
    expect(await read(AdminPaymentMessagesPage())).toContain("Every message was handled");
  });
});
