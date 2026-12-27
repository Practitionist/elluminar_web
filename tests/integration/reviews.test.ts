import { beforeEach, describe, expect, it, vi } from "vitest";

import { changeMemberRole } from "@/actions/members";
import { chooseNotice } from "@/actions/notifications";
import {
  answerReview,
  deleteReview,
  keepReview,
  publishReview,
  removeReviewAnswer,
  reportReview,
  saveReview,
  takeDownReview,
} from "@/actions/reviews";
import CoursePage from "@/app/(marketing)/courses/[tenantSlug]/[courseSlug]/page";
import ProjectPage from "@/app/(marketing)/projects/[tenantSlug]/[projectSlug]/page";
import { finalizeRefund } from "@/lib/commerce/refunds";
import { hasConsent } from "@/lib/consent";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { istDay, istDayStart } from "@/lib/ist";
import { sweepReminders } from "@/lib/reminders";
import { purgeReviews } from "@/lib/reviews/daily";
import { loadProductReviews } from "@/lib/reviews/public";
import { loadStaffReviews } from "@/lib/reviews/staff";

import { renderPage, textOf } from "../support/render";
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
  type TestUser,
} from "./support/fixtures";
import { actAs, runAs } from "./support/session";

/** Reviews: who may write one, what everyone sees of it, and what staff and the studio can do (issue #134, part 1). */

const DAY = 86_400_000;
const GOOD = "Clear lessons, and the exercises took me further.";
const RUDE = "The mentor is an idiot and should not teach at all.";
const mail = vi.mocked(sendEmail);

beforeEach(() => {
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
});

type Words = Partial<{ stars: number; body: string; showName: boolean; nameWasShown: boolean; saysPassed: boolean }>;
const save = (user: TestUser, productId: string, words: Words = {}) =>
  runAs(user, () =>
    saveReview({ productId, stars: 4, body: GOOD, showName: false, nameWasShown: false, saysPassed: false, ...words }),
  );
const errorOf = async (result: Promise<{ serverError?: string } | undefined>) => (await result)?.serverError;
const reviewOf = (user: TestUser, productId: string) =>
  db.productReview.findUniqueOrThrow({ where: { userId_productId: { userId: user.id, productId } } });
const seenOf = async (user: TestUser, productId: string) => {
  const { id, updatedAt } = await reviewOf(user, productId);
  return { reviewId: id, seen: updatedAt };
};

async function studio() {
  const { tenant, owner } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const page = async () =>
    renderPage(
      CoursePage({ params: Promise.resolve({ tenantSlug: tenant.slug, courseSlug: course.slug }) }),
    );
  /** Someone who finished half of the free course. */
  const student = async () => {
    const user = await createUser();
    await enrol(user, course.id, { progressBps: 5000 });
    return user;
  };
  return { tenant, owner, course, page, student };
}

async function refundItem(orderId: string) {
  const item = await db.orderItem.findFirstOrThrow({ where: { orderId } });
  const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
  const refund = await db.refund.create({
    data: {
      paymentId: payment.id,
      orderItemId: item.id,
      amountMinor: item.totalMinor,
      reason: "GOODWILL",
      status: "PROCESSING",
      decidedAt: new Date(),
    },
  });
  expect(await finalizeRefund(refund.id, { providerRefundRef: `rfnd_${item.id}` })).toBe(true);
}

type RunContext = Awaited<ReturnType<typeof createProjectRun>>;
const markRun = (ctx: RunContext, decision: "PASS" | "FAIL", completedAt = new Date()) =>
  db.projectReview.create({
    data: {
      projectRunId: ctx.projectRun.id,
      kind: "MENTOR_FINAL",
      status: "COMPLETED",
      decision,
      reviewerId: ctx.mentor.id,
      mentorAssignmentId: ctx.assignment.id,
      overallScoreBps: decision === "PASS" ? 8000 : 4000,
      completedAt,
    },
  });

describe("who may review a course", () => {
  it("needs a third of it, counted on the server", async () => {
    const { course } = await studio();
    const user = await createUser();
    expect(await errorOf(save(user, course.id))).toMatch(/Only people who took this course/);
    const enrollment = await enrol(user, course.id, { progressBps: 3332 });
    expect(await errorOf(save(user, course.id))).toMatch(/finished a third/);
    await db.enrollment.update({ where: { id: enrollment.id }, data: { progressBps: 3333 } });
    expect(await errorOf(save(user, course.id))).toBeUndefined();
    expect(await reviewOf(user, course.id)).toMatchObject({
      enrollmentId: enrollment.id,
      projectRunId: null,
      source: "FREE",
      status: "PUBLISHED",
    });
  });

  it("someone who paid is marked so; after the refund the review stays, says it, and can be changed, but no new one is written", async () => {
    const { course, page } = await studio();
    const [stays, late] = [await createUser(), await createUser()];
    const orders = [];
    for (const user of [stays, late]) {
      orders.push((await buy(user, [course.id])).orderId);
      await db.enrollment.updateMany({ where: { userId: user.id }, data: { progressBps: 5000 } });
    }
    expect(await errorOf(save(stays, course.id))).toBeUndefined();
    expect((await reviewOf(stays, course.id)).source).toBe("BOUGHT");
    let text = textOf(await page());
    expect(text).toContain("Bought this course");
    expect(text).not.toContain("got a refund");

    for (const orderId of orders) await refundItem(orderId);
    text = textOf(await page());
    expect(text).toContain("This person got a refund");
    expect(await errorOf(save(stays, course.id, { stars: 1 }))).toBeUndefined();
    expect(await errorOf(save(late, course.id))).toMatch(/refunded doesn't count/);
  });

  it("a seat counts and says so, also after the contract ended; access that staff took back does not count", async () => {
    const { course, page } = await studio();
    const college = (await createTenant({ type: "COLLEGE" })).tenant;
    const license = await db.license.create({
      data: {
        organizationId: college.id,
        kind: "CATALOG",
        // A free trial is an organisation's gift, so it reads the same as a paid contract.
        basis: "TRIAL",
        scopeAll: true,
        seats: 5,
        startsAt: new Date(Date.now() - 40 * DAY),
        endsAt: new Date(Date.now() - DAY),
        status: "EXPIRED",
        activatedAt: new Date(Date.now() - 40 * DAY),
      },
    });
    const [ended, revoked, gift] = [await createUser(), await createUser(), await createUser()];
    const admin = await createUser({ role: "admin" });
    await enrol(ended, course.id, {
      progressBps: 5000,
      grant: { source: "ORG_LICENSE", licenseId: license.id, revokedAt: new Date(), revokeReason: "LICENSE_ENDED" },
    });
    await enrol(revoked, course.id, {
      progressBps: 5000,
      grant: { source: "ADMIN_GRANT", grantedById: admin.id, revokedAt: new Date(), revokeReason: "STAFF_REVOKED" },
    });
    await enrol(gift, course.id, { progressBps: 5000, grant: { source: "ADMIN_GRANT", grantedById: admin.id } });
    expect(await errorOf(save(ended, course.id))).toBeUndefined();
    expect(await errorOf(save(revoked, course.id))).toMatch(/Only people who took/);
    expect(await errorOf(save(gift, course.id))).toBeUndefined();
    const text = textOf(await page());
    expect(text).toContain("Took part through an organisation");
    expect(text).toContain("Took part for free");
  });

  it("nobody of the studio, no former member and no staff", async () => {
    const { tenant, owner, course } = await studio();
    const former = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: former.id, role: "ORG_INSTRUCTOR", status: "REMOVED" },
    });
    const staff = await createUser({ role: "admin" });
    for (const user of [owner, former, staff]) {
      await enrol(user, course.id, { progressBps: 10_000 });
      expect(await errorOf(save(user, course.id)), user.name).toMatch(/You belong to the team/);
    }
    expect(await db.productReview.count()).toBe(0);
  });

  it("whoever joins the studio later is no longer shown or counted, and can only delete", async () => {
    const { tenant, course, student } = await studio();
    const user = await student();
    await save(user, course.id);
    expect((await loadProductReviews(course)).reviews).toHaveLength(1);
    await db.membership.create({
      data: { organizationId: tenant.id, userId: user.id, role: "ORG_INSTRUCTOR" },
    });
    expect((await loadProductReviews(course)).reviews).toEqual([]);
    expect(await errorOf(save(user, course.id, { stars: 5 }))).toMatch(/You belong to the team/);
    expect(await errorOf(runAs(user, () => deleteReview({ productId: course.id })))).toBeUndefined();
  });
});

describe("the proof", () => {
  it("of another person or another item is refused by the database", async () => {
    const { tenant, course, student } = await studio();
    const [mine, theirs] = [await student(), await student()];
    const other = (await createCourse(tenant.id)).course;
    const enrollment = await db.enrollment.findFirstOrThrow({ where: { userId: theirs.id } });
    const row = {
      productId: course.id,
      userId: mine.id,
      enrollmentId: enrollment.id,
      source: "FREE",
      stars: 5,
      body: GOOD,
      status: "PUBLISHED",
    } as const;
    const key = /product_reviews_user_id_product_id_enrollment_id_fkey/;
    await expect(db.productReview.create({ data: row })).rejects.toSatisfy((e) => key.test(databaseMessage(e)));
    await expect(
      db.productReview.create({ data: { ...row, userId: theirs.id, productId: other.id } }),
    ).rejects.toSatisfy((e) => key.test(databaseMessage(e)));
    const run = await createProjectRun({ organizationId: tenant.id, learnerId: theirs.id });
    await expect(
      db.productReview.create({
        data: { ...row, productId: run.project.id, enrollmentId: null, projectRunId: run.projectRun.id },
      }),
    ).rejects.toThrow();
    // Theirs, about the right course.
    await db.productReview.create({ data: { ...row, userId: theirs.id } });
  });

  it("is exactly one, and a row that contradicts itself is refused", async () => {
    const { course, student } = await studio();
    const user = await student();
    await save(user, course.id);
    const { id } = await reviewOf(user, course.id);
    const change = (data: Parameters<typeof db.productReview.update>[0]["data"]) =>
      db.productReview.update({ where: { id }, data });
    for (const [rule, data] of [
      ["exactly_one_proof", { enrollmentId: null }],
      ["stars_range", { stars: 6 }],
      ["says_passed_of_project", { saysPassed: true }],
      ["text_unless_deleted", { body: "too short" }],
      ["text_unless_deleted", { status: "DELETED" }],
      ["taken_down_complete", { status: "TAKEN_DOWN" }],
      ["answer_complete", { answer: "Thank you." }],
    ] as const) {
      await expect(change(data), rule).rejects.toSatisfy((e) =>
        databaseMessage(e).includes(`product_reviews_${rule}`),
      );
    }
  });
});

describe("a project", () => {
  const publish = (id: string) =>
    db.product.update({ where: { id }, data: { visibility: "MARKETPLACE" } });

  it("can be reviewed after the final marking, whatever it said, and never says that somebody failed", async () => {
    const { tenant } = await studio();
    const learner = await createUser();
    const ctx = await createProjectRun({ organizationId: tenant.id, learnerId: learner.id });
    await publish(ctx.project.id);
    expect(await errorOf(save(learner, ctx.project.id))).toMatch(/final marking/);
    await markRun(ctx, "FAIL");
    await db.projectRun.update({
      where: { id: ctx.projectRun.id },
      data: { status: "FAILED", completedAt: new Date(), finalScoreBps: 4000 },
    });
    expect(await errorOf(save(learner, ctx.project.id, { saysPassed: true }))).toMatch(/that you passed/);
    const page = async () =>
      textOf(
        await renderPage(
          ProjectPage({ params: Promise.resolve({ tenantSlug: tenant.slug, projectSlug: ctx.project.slug }) }),
        ),
      );
    // The page explains passing in general, so what counts is that the review adds no such word.
    const verdictWords = (text: string) => text.match(/\b(pass|passed|fail|failed)\b/gi) ?? [];
    const before = await page();
    expect(await errorOf(save(learner, ctx.project.id))).toBeUndefined();
    const after = await page();
    expect(after).toContain(GOOD);
    expect(verdictWords(after)).toEqual(verdictWords(before));
    // Its mentor is not a neutral voice.
    expect(await errorOf(save(ctx.mentor, ctx.project.id))).toMatch(/You belong to the team/);
  });

  it("says “Passed” only when it is ticked and true, and says that a purchase was refunded", async () => {
    const ctx = await boughtProject({
      run: { status: "PASSED", completedAt: new Date(), finalScoreBps: 8000, mentorKickoffAt: new Date(Date.now() - 9 * DAY) },
    });
    await markRun(ctx, "PASS");
    const shown = async () => (await loadProductReviews(ctx.project)).reviews[0];
    await save(ctx.learner, ctx.project.id);
    expect(await shown()).toMatchObject({ passed: false, refunded: false, source: "Bought this project" });
    await save(ctx.learner, ctx.project.id, { saysPassed: true });
    expect(await shown()).toMatchObject({ passed: true });
    await db.orderItem.update({ where: { id: ctx.item.id }, data: { fulfillmentStatus: "REFUNDED" } });
    expect(await shown()).toMatchObject({ refunded: true });
  });
});

describe("one review for each person and item", () => {
  it("two clicks at once make one, and a change keeps the old text and the place in the list", async () => {
    const { course, student } = await studio();
    const [first, second] = [await student(), await student()];
    const results = await Promise.all([save(first, course.id), save(first, course.id, { stars: 5 })]);
    expect(results.map((r) => r?.serverError)).toEqual([undefined, undefined]);
    await save(second, course.id);
    const before = await reviewOf(first, course.id);
    await db.productReviewVersion.deleteMany();
    await save(first, course.id, { stars: 1, body: "It got worse with every section, sadly." });
    const after = await reviewOf(first, course.id);
    expect(after).toMatchObject({ stars: 1, createdAt: before.createdAt, editedAt: expect.any(Date) });
    expect(await db.productReviewVersion.findMany()).toMatchObject([{ body: GOOD, stars: before.stars }]);
    expect((await loadProductReviews(course)).reviews.map((r) => r.id)).toEqual([
      (await reviewOf(second, course.id)).id,
      after.id,
    ]);
  });

  it("deleting takes the text, the name and the answer away at once and the row after 90 days; a new one can follow", async () => {
    const { course, student } = await studio();
    const user = await student();
    await save(user, course.id, { showName: true });
    const remove = () => runAs(user, () => deleteReview({ productId: course.id }));
    await remove();
    await remove();
    expect(await reviewOf(user, course.id)).toMatchObject({ status: "DELETED", body: null, showName: false });
    expect(await hasConsent({ userId: user.id, purpose: "REVIEW_NAME_PUBLIC" })).toBe(false);
    expect((await loadProductReviews(course)).reviews).toEqual([]);

    await save(user, course.id, { body: "A second look, and I still like this course." });
    expect(await reviewOf(user, course.id)).toMatchObject({ status: "PUBLISHED", deletedAt: null });
    await remove();
    expect(await purgeReviews(new Date(Date.now() + 89 * DAY))).toEqual({
      reviewVersionsPurged: 0,
      deletedReviewsPurged: 0,
    });
    await purgeReviews(new Date(Date.now() + 91 * DAY));
    expect(await db.productReview.count()).toBe(0);
    expect(await db.productReviewVersion.count()).toBe(0);
  });
});

describe("a bad review and a good one", () => {
  it("are treated the same: at once, or read by staff first when the text holds an insult", async () => {
    const { course, student } = await studio();
    const texts = [GOOD, RUDE, "Great notes, call me on 98765 43210 if you want them."];
    for (const body of texts) {
      const [one, five] = [await student(), await student()];
      await save(one, course.id, { stars: 1, body });
      await save(five, course.id, { stars: 5, body });
      const statuses = [await reviewOf(one, course.id), await reviewOf(five, course.id)].map((r) => r.status);
      expect(statuses).toEqual(Array(2).fill(body === GOOD ? "PUBLISHED" : "HELD"));
    }
    // Newest first, whatever the stars.
    expect((await loadProductReviews(course)).reviews.map((r) => r.stars)).toEqual([5, 1]);
    expect((await loadStaffReviews()).held).toHaveLength(4);
  });

  it("the average and the number appear with the fifth review, on the page and for search engines", async () => {
    const { course, page, student } = await studio();
    for (const stars of [1, 5, 5, 5]) await save(await student(), course.id, { stars });
    let html = await page();
    expect(textOf(html)).toContain(GOOD);
    expect(textOf(html)).not.toMatch(/out of 5,/);
    expect(html).not.toContain("aggregateRating");
    await save(await student(), course.id, { stars: 2 });
    html = await page();
    expect(textOf(html)).toContain("3.6 out of 5, from 5 reviews");
    expect(html).toContain('"aggregateRating"');
    expect(html).toContain('"ratingValue":3.6');
  });

  it("nothing in a text works, and without reviews there is no word about them", async () => {
    const { course, page, student } = await studio();
    expect(textOf(await page())).not.toMatch(/\breviews?\b/i);
    const body = '<img src=x onerror=alert(1)> [a prize](https://prize.example.test) https://prize.example.test';
    await save(await student(), course.id, { body });
    const html = await page();
    expect(textOf(html)).toContain(body);
    expect(html).not.toContain('href="https://prize');
    expect(html).not.toContain("<img src=x");
  });
});

describe("the name", () => {
  it("is short, and shown only while the person agrees", async () => {
    const { course, page, student } = await studio();
    const user = await student();
    await db.user.update({ where: { id: user.id }, data: { name: "Asha Mehta" } });
    await save(user, course.id);
    expect(textOf(await page())).toContain("A student");
    expect(await db.consentRecord.count()).toBe(0);

    await save(user, course.id, { showName: true });
    let text = textOf(await page());
    expect(text).toContain("Asha M.");
    expect(text).not.toContain("Mehta");
    expect(await hasConsent({ userId: user.id, purpose: "REVIEW_NAME_PUBLIC" })).toBe(true);

    await save(user, course.id, { showName: false });
    text = textOf(await page());
    expect(text).not.toContain("Asha");
    expect(await hasConsent({ userId: user.id, purpose: "REVIEW_NAME_PUBLIC" })).toBe(false);
  });

  it("goes when the account is erased", async () => {
    const { course, page, student } = await studio();
    const user = await student();
    await db.user.update({ where: { id: user.id }, data: { name: "Asha Mehta" } });
    await save(user, course.id, { showName: true });
    await db.user.update({ where: { id: user.id }, data: { erasedAt: new Date() } });
    expect(textOf(await page())).not.toContain("Asha");
  });
});

describe("staff", () => {
  it("take a review down only as they saw it, tell its writer why, and can put it back", async () => {
    const { course, student } = await studio();
    const [user, reader] = [await student(), await createUser()];
    const staff = await createUser({ role: "admin" });
    await save(user, course.id, { stars: 1 });
    const before = await seenOf(user, course.id);
    expect(await errorOf(runAs(user, () => reportReview({ reviewId: before.reviewId, reason: "INSULT" })))).toMatch(
      /can't report/,
    );
    const report = () => reportReview({ reviewId: before.reviewId, reason: "PERSONAL_DATA" });
    await runAs(reader, report);
    await runAs(reader, report);
    expect(await db.productReviewReport.count()).toBe(1);
    expect((await loadStaffReviews()).reported).toMatchObject([{ reports: [{ reason: "PERSONAL_DATA", times: 1 }] }]);

    actAs(reader);
    expect(await errorOf(takeDownReview({ ...before, reason: "PERSONAL_DATA" }))).toMatch(/Admin/);
    // The writer changes it while staff read the old one.
    await save(user, course.id, { stars: 2 });
    actAs(staff);
    expect(await errorOf(takeDownReview({ ...before, reason: "PERSONAL_DATA" }))).toMatch(/has changed/);
    const now = await seenOf(user, course.id);
    expect(await errorOf(takeDownReview({ ...now, reason: "PERSONAL_DATA" }))).toBeUndefined();
    expect((await loadProductReviews(course)).reviews).toEqual([]);
    expect(await db.notification.findFirstOrThrow({ where: { userId: user.id } })).toMatchObject({
      body: expect.stringContaining("personal data"),
    });
    expect((await loadStaffReviews()).reported).toEqual([]);

    expect(await errorOf(save(user, course.id, { stars: 2 }))).toMatch(/Change what was wrong/);
    actAs(staff);
    expect(await errorOf(publishReview(await seenOf(user, course.id)))).toBeUndefined();
    expect((await loadProductReviews(course)).reviews).toHaveLength(1);
    expect(await db.auditLog.count({ where: { entityType: "ProductReview" } })).toBe(2);
  });

  it("read what comes after a review they took down, also when its writer deleted it, until they publish one", async () => {
    const { course, student } = await studio();
    const user = await student();
    const staff = await createUser({ role: "admin" });
    const waiting = async () => (await loadStaffReviews()).held.length;
    await save(user, course.id);
    actAs(staff);
    await takeDownReview({ ...(await seenOf(user, course.id)), reason: "PERSONAL_DATA" });

    expect((await save(user, course.id, { body: `${GOOD}!` }))?.data?.status).toBe("HELD");
    expect(await waiting()).toBe(1);
    expect(await errorOf(runAs(user, () => deleteReview({ productId: course.id })))).toBeUndefined();
    expect((await save(user, course.id))?.data?.status).toBe("HELD");
    // Another text of one that waits, and the stars alone, wait as well.
    expect((await save(user, course.id, { body: `${GOOD} Really.`, stars: 5 }))?.data?.status).toBe("HELD");
    expect((await loadProductReviews(course)).reviews).toEqual([]);

    actAs(staff);
    expect(await errorOf(publishReview(await seenOf(user, course.id)))).toBeUndefined();
    expect((await save(user, course.id, { body: `${GOOD} It still holds.` }))?.data?.status).toBe("PUBLISHED");
    await runAs(user, () => deleteReview({ productId: course.id }));
    expect((await save(user, course.id))?.data?.status).toBe("PUBLISHED");
    expect(await waiting()).toBe(0);
  });

  it("leave a reported review alone, and publish one that waited", async () => {
    const { course, student } = await studio();
    const [user, rude, reader] = [await student(), await student(), await createUser()];
    const staff = await createUser({ role: "admin" });
    await save(user, course.id);
    await save(rude, course.id, { body: RUDE });
    const { reviewId } = await seenOf(user, course.id);
    await runAs(reader, () => reportReview({ reviewId, reason: "ADVERTISING" }));
    actAs(staff);
    await keepReview(await seenOf(user, course.id));
    await publishReview(await seenOf(rude, course.id));
    expect(await loadStaffReviews()).toMatchObject({ held: [], reported: [] });
    expect((await loadProductReviews(course)).reviews).toHaveLength(2);
    // Only the stars change, and staff have read this text.
    await save(rude, course.id, { body: RUDE, stars: 5 });
    expect((await reviewOf(rude, course.id)).status).toBe("PUBLISHED");
  });

  it("see many alike from new accounts in a day, which stay online", async () => {
    const { course, student } = await studio();
    for (let i = 0; i < 5; i += 1) await save(await student(), course.id, { stars: 5 });
    expect((await loadStaffReviews()).surges).toMatchObject([{ productId: course.id, stars: 5, reviews: 5 }]);
    expect((await loadProductReviews(course)).reviews).toHaveLength(5);
  });
});

describe("staff and a long list", () => {
  it("reach every review that was taken down, page by page", async () => {
    const { course, student } = await studio();
    const staff = await createUser({ role: "admin" });
    const ids = [];
    for (let i = 0; i < 51; i += 1) {
      const user = await student();
      const { id: enrollmentId } = await db.enrollment.findFirstOrThrow({ where: { userId: user.id } });
      const { id } = await db.productReview.create({
        data: {
          productId: course.id,
          userId: user.id,
          enrollmentId,
          source: "FREE",
          stars: 3,
          body: GOOD,
          status: "TAKEN_DOWN",
          takenDownReason: "ADVERTISING",
          takenDownById: staff.id,
          takenDownAt: new Date(Date.now() - (i + 100) * DAY),
        },
      });
      ids.push(id);
    }
    const [first, second] = [await loadStaffReviews(1), await loadStaffReviews(2)];
    expect(first).toMatchObject({ takenDownTotal: 51, pages: 2 });
    expect([...first.takenDown, ...second.takenDown].map((r) => r.review.id)).toEqual(ids);
  });
});

describe("what a proof and a name rest on", () => {
  it("somebody of the team who is made a student stays excluded, and a student of the studio is not", async () => {
    const { tenant, owner, course, student } = await studio();
    const [teacher, learner] = [await student(), await student()];
    await save(teacher, course.id);
    const membership = await db.membership.create({
      data: { organizationId: tenant.id, userId: teacher.id, role: "ORG_INSTRUCTOR" },
    });
    await db.membership.create({
      data: { organizationId: tenant.id, userId: learner.id, role: "ORG_STUDENT" },
    });
    actAs(owner);
    const change = await changeMemberRole({
      tenantSlug: tenant.slug,
      membershipId: membership.id,
      role: "ORG_STUDENT",
    });
    expect(change?.serverError).toBeUndefined();
    expect((await loadProductReviews(course)).reviews).toEqual([]);
    expect(await errorOf(save(teacher, course.id, { stars: 5 }))).toMatch(/You belong to the team/);
    expect(await errorOf(save(learner, course.id))).toBeUndefined();
  });

  it("a membership whose only payment was lost in a dispute is none, and one that ran out is", async () => {
    const { course } = await studio();
    const plan = await createPlan("PLUS", "Plus");
    const member = async (ref: string, lost: boolean) => {
      const user = await createUser();
      const { id: subscriptionId } = await db.subscription.create({
        data: { userId: user.id, planId: plan.id, mode: "TEST", providerSubRef: `sub_${ref}`, status: "CANCELLED" },
      });
      const payment = await db.payment.create({
        data: {
          subscriptionId,
          provider: "RAZORPAY",
          mode: "TEST",
          providerPaymentRef: `pay_${ref}`,
          amountMinor: 100n,
          status: "CAPTURED",
          capturedAt: new Date(),
        },
      });
      if (lost) {
        const at = new Date();
        await db.paymentDispute.create({
          data: {
            mode: "TEST",
            providerDisputeRef: `disp_${ref}`,
            providerPaymentRef: `pay_${ref}`,
            paymentId: payment.id,
            status: "LOST",
            amountMinor: 100n,
            amountDeductedMinor: 100n,
            lastEventAt: at,
            decidedAt: at,
            settledAt: at,
            settledMinor: 100n,
          },
        });
      }
      await enrol(user, course.id, {
        progressBps: 5000,
        grant: { source: "SUBSCRIPTION", subscriptionId, revokedAt: new Date(), revokeReason: "SUBSCRIPTION_ENDED" },
      });
      return user;
    };
    expect(await errorOf(save(await member("ended", false), course.id))).toBeUndefined();
    expect(await errorOf(save(await member("lost", true), course.id))).toMatch(/Only people who took/);
  });

  it("an older form does not bring back a name that was taken away since, and a new tick does", async () => {
    const { course, student } = await studio();
    const user = await student();
    await save(user, course.id, { showName: true });
    await save(user, course.id, { showName: false, nameWasShown: true });
    const old = await save(user, course.id, { stars: 2, showName: true, nameWasShown: true });
    expect(old?.data).toMatchObject({ nameStaysAway: true });
    expect(await reviewOf(user, course.id)).toMatchObject({ stars: 2, showName: false });
    expect(await hasConsent({ userId: user.id, purpose: "REVIEW_NAME_PUBLIC" })).toBe(false);
    await save(user, course.id, { showName: true, nameWasShown: false });
    expect((await reviewOf(user, course.id)).showName).toBe(true);
  });
});

describe("the studio's answer", () => {
  it("is given once, by an owner or admin, to a review of its own item", async () => {
    const { tenant, owner, course, page, student } = await studio();
    const stranger = await studio();
    const user = await student();
    await save(user, course.id, { stars: 2 });
    const seen = await seenOf(user, course.id);
    const answer = (by: TestUser, tenantSlug: string, text = "Thank you, we fixed section two.") =>
      errorOf(runAs(by, () => answerReview({ tenantSlug, ...seen, answer: text })));
    const teacher = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: teacher.id, role: "ORG_INSTRUCTOR" },
    });
    expect(await answer(stranger.owner, stranger.tenant.slug)).toMatch(/has changed/);
    expect(await answer(teacher, tenant.slug)).toMatch(/permission/);
    expect(await answer(owner, tenant.slug, "Call us on 98765 43210, please.")).toMatch(/phone numbers/);
    expect(await answer(owner, tenant.slug)).toBeUndefined();
    expect(await answer(owner, tenant.slug, "And another thing.")).toMatch(/has changed/);
    expect(textOf(await page())).toContain(`Answer from ${tenant.displayName}`);

    actAs(await createUser({ role: "admin" }));
    await removeReviewAnswer({ ...(await seenOf(user, course.id)), reason: "PERSONAL_DATA" });
    expect(textOf(await page())).not.toContain("Answer from");
    expect(await db.notification.count({ where: { userId: owner.id } })).toBe(1);
  });
});

describe("the question by email", () => {
  /** Noon in India, seven days after `finishedAt` in the calendar. */
  const weekLater = (finishedAt: Date) => istDayStart(istDay(finishedAt) + 7, 12);
  const asked = () =>
    mail.mock.calls.filter(([m]) => m.kind === "review-request").map(([m]) => m.to).sort();

  it("comes once, seven days after finishing, and not to who reviewed, who switched it off or who teaches", async () => {
    const { tenant, course } = await studio();
    const finishedAt = new Date(Date.now() - DAY);
    const people = await Promise.all(Array.from({ length: 5 }, () => createUser()));
    const [plain, wrote, off, teacher, halfway] = people as [TestUser, TestUser, TestUser, TestUser, TestUser];
    for (const user of [plain, wrote, off, teacher]) {
      await enrol(user, course.id, { progressBps: 10_000, completedAt: finishedAt });
    }
    await enrol(halfway, course.id, { progressBps: 5000 });
    await save(wrote, course.id);
    await runAs(off, () => chooseNotice({ kind: "review-request", channel: "EMAIL", on: false }));
    await db.membership.create({
      data: { organizationId: tenant.id, userId: teacher.id, role: "ORG_INSTRUCTOR" },
    });

    const day = weekLater(finishedAt);
    await sweepReminders(new Date(day.getTime() - DAY));
    expect(asked()).toEqual([]);
    await Promise.all([sweepReminders(day), sweepReminders(day)]);
    await sweepReminders(new Date(day.getTime() + 2 * 3_600_000));
    await sweepReminders(new Date(day.getTime() + DAY));
    expect(asked()).toEqual([plain.email]);
    const [message] = mail.mock.calls.find(([m]) => m.kind === "review-request")!;
    expect(message.stop?.page).toContain("/unsubscribe/");
    expect(message.text).toContain(`/learn/reviews/${course.id}`);
  });

  it("asks about a project once, from its first final marking", async () => {
    const { tenant } = await studio();
    const learner = await createUser();
    const markedAt = new Date(Date.now() - DAY);
    const ctx = await createProjectRun({
      organizationId: tenant.id,
      learnerId: learner.id,
      run: { status: "PASSED", completedAt: markedAt, finalScoreBps: 8000 },
    });
    await markRun(ctx, "PASS", markedAt);
    await sweepReminders(weekLater(markedAt));
    await sweepReminders(weekLater(markedAt));
    expect(asked()).toEqual([learner.email]);
  });
});
