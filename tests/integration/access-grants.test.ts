import { describe, expect, it } from "vitest";

import { decideRefund, requestRefund } from "@/actions/refunds";
import { finalizeProjectInstance } from "@/actions/project-work";
import { resolveCourseAccess } from "@/lib/commerce/entitlements";
import { finalizeRefund } from "@/lib/commerce/refunds";
import { handleRazorpaySubscriptionEvent } from "@/lib/commerce/subscriptions";
import { redeemFromCreditPool } from "@/lib/enterprise/credit";
import { activateSeatsForUser, importRosterRows, revokeSeatCore } from "@/lib/enterprise/roster";
import { db } from "@/lib/db";

import { buy } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import { createCourse, createTenant, createUser, type TestUser } from "./support/fixtures";
import { actAs } from "./support/session";

/**
 * Access grants over an existing self-paced enrollment, seat membership, and
 * refund/verdict ordering for projects. (user, course, cohort) is unique with
 * NULLS NOT DISTINCT, so a learner has at most one self-paced row per course
 * and every grant path must reuse it. Each test fails on the code before the fix.
 */

const DAY = 86_400_000;

async function enrol(user: TestUser, courseId: string, data: Record<string, unknown>) {
  const { organizationId } = await db.course.findUniqueOrThrow({
    where: { id: courseId },
    select: { organizationId: true },
  });
  return db.enrollment.create({
    data: { organizationId, userId: user.id, courseId, source: "FREE", ...data },
  });
}

async function enterprise() {
  const { tenant, owner } = await createTenant({ type: "ENTERPRISE" });
  return { tenant, owner };
}

const licence = (organizationId: string, data: Record<string, unknown> = {}) =>
  db.orgLicense.create({
    data: {
      organizationId,
      kind: "CATALOG",
      scopeAll: true,
      seats: 5,
      startsAt: new Date(Date.now() - DAY),
      endsAt: new Date(Date.now() + 30 * DAY),
      status: "ACTIVE",
      ...data,
    },
  });

async function liveSubscription(user: TestUser) {
  const plan = await db.subscriptionPlan.create({
    data: {
      code: `PLUS-${Math.random().toString(36).slice(2, 8)}`,
      name: "Plus",
      libraryAccess: true,
    },
  });
  return db.subscription.create({
    data: {
      userId: user.id,
      planId: plan.id,
      providerSubRef: `sub_${Math.random().toString(36).slice(2, 10)}`,
      status: "ACTIVE",
      currentPeriodStart: new Date(Date.now() - DAY),
      currentPeriodEnd: new Date(Date.now() + 29 * DAY),
    },
  });
}

describe("lazy course access over an existing enrollment", () => {
  it("a licence seat reactivates an expired row instead of failing on the unique", async () => {
    const { tenant: seller } = await createTenant();
    const { course } = await createCourse(seller.id);
    const { tenant } = await enterprise();
    const learner = await createUser();
    const old = await enrol(learner, course.id, {
      status: "EXPIRED",
      expiresAt: new Date(Date.now() - DAY),
      progressBps: 4000,
    });
    const l = await licence(tenant.id);
    await db.licenseSeat.create({
      data: { organizationId: tenant.id, licenseId: l.id, userId: learner.id, status: "ACTIVATED" },
    });

    const result = await resolveCourseAccess(learner.id, course.id);
    expect(result.access).toBe(true);
    expect(result.enrollment?.id).toBe(old.id);
    const row = await db.enrollment.findUniqueOrThrow({ where: { id: old.id } });
    expect(row).toMatchObject({
      status: "ACTIVE",
      source: "ORG_LICENSE",
      orgLicenseId: l.id,
      expiresAt: l.endsAt,
      progressBps: 4000, // history stays
    });
    expect(await db.enrollment.count({ where: { userId: learner.id } })).toBe(1);
  });

  it("a subscription reactivates a revoked row and an active-but-lapsed one", async () => {
    const { tenant } = await createTenant();
    const { course: refunded } = await createCourse(tenant.id);
    const { course: lapsed } = await createCourse(tenant.id);
    const learner = await createUser();
    const a = await enrol(learner, refunded.id, { status: "REVOKED" });
    const b = await enrol(learner, lapsed.id, {
      status: "ACTIVE", // not yet swept by the daily job
      expiresAt: new Date(Date.now() - DAY),
    });
    const sub = await liveSubscription(learner);

    for (const [courseId, rowId] of [
      [refunded.id, a.id],
      [lapsed.id, b.id],
    ] as const) {
      const result = await resolveCourseAccess(learner.id, courseId);
      expect(result.access).toBe(true);
      expect(result.enrollment?.id).toBe(rowId);
      expect(await db.enrollment.findUniqueOrThrow({ where: { id: rowId } })).toMatchObject({
        status: "ACTIVE",
        source: "SUBSCRIPTION",
        subscriptionId: sub.id,
        expiresAt: sub.currentPeriodEnd,
      });
    }
  });

  it("concurrent first visits settle on one row", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const fresh = await createUser();
    const returning = await createUser();
    await enrol(returning, course.id, { status: "EXPIRED", expiresAt: new Date(Date.now() - DAY) });
    await liveSubscription(fresh);
    await liveSubscription(returning);

    for (const user of [fresh, returning]) {
      const results = await Promise.all(
        Array.from({ length: 4 }, () => resolveCourseAccess(user.id, course.id)),
      );
      expect(results.every((r) => r.access)).toBe(true);
      expect(new Set(results.map((r) => r.enrollment?.id)).size).toBe(1);
      expect(await db.enrollment.count({ where: { userId: user.id } })).toBe(1);
    }
  });
});

describe("a purchase over a granted row is lifetime access", () => {
  it("buying a course held through a subscription survives the subscription ending", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const sub = await liveSubscription(learner);
    const row = await enrol(learner, course.id, {
      source: "SUBSCRIPTION",
      subscriptionId: sub.id,
      expiresAt: sub.currentPeriodEnd,
      completedAt: new Date(),
      status: "COMPLETED",
    });

    await buy(learner, [course.id]);
    const bought = await db.enrollment.findUniqueOrThrow({ where: { id: row.id } });
    expect(bought).toMatchObject({
      source: "PURCHASE",
      expiresAt: null,
      subscriptionId: null,
      orgLicenseId: null,
      status: "COMPLETED", // completion history kept
    });

    await handleRazorpaySubscriptionEvent("subscription.cancelled", {
      payload: { subscription: { entity: { id: sub.providerSubRef!, status: "cancelled" } } },
    });
    expect((await db.subscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe(
      "CANCELLED",
    );
    const after = await resolveCourseAccess(learner.id, course.id);
    expect(after.access).toBe(true);
    expect(after.enrollment?.id).toBe(row.id);
  });

  it("buying a course whose licence row already expired grants access at once", async () => {
    const { tenant: seller } = await createTenant();
    const { course } = await createCourse(seller.id);
    const { tenant } = await enterprise();
    const l = await licence(tenant.id);
    const learner = await createUser();
    const row = await enrol(learner, course.id, {
      source: "ORG_LICENSE",
      orgLicenseId: l.id,
      status: "EXPIRED",
      expiresAt: new Date(Date.now() - DAY),
    });

    await buy(learner, [course.id]);
    expect(await db.enrollment.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: "ACTIVE",
      source: "PURCHASE",
      orgLicenseId: null,
      expiresAt: null,
    });
  });
});

describe("seats, membership and credit pools", () => {
  it("an activated seat makes the holder a member, who can then redeem from the pool", async () => {
    const { tenant: seller } = await createTenant();
    const { course } = await createCourse(seller.id, { priceMinor: 50_000n });
    const { tenant } = await enterprise();
    const learner = await createUser();
    const seats = await licence(tenant.id);
    const pool = await licence(tenant.id, {
      kind: "CREDIT_POOL",
      scopeAll: false,
      seats: 0,
      contractValueMinor: 1_000_000n,
    });

    const result = await importRosterRows(tenant.id, seats.id, [{ email: learner.email }]);
    expect(result.invited).toEqual([]); // verified: seated directly
    expect(
      await db.membership.findUniqueOrThrow({
        where: { organizationId_userId: { organizationId: tenant.id, userId: learner.id } },
      }),
    ).toMatchObject({ role: "MEMBER", status: "ACTIVE" });

    // An expired self-paced row is what the pool pays to bring back.
    const old = await enrol(learner, course.id, {
      status: "EXPIRED",
      expiresAt: new Date(Date.now() - DAY),
    });
    const redeemed = await redeemFromCreditPool({
      licenseId: pool.id,
      userId: learner.id,
      itemType: "COURSE",
      courseId: course.id,
    });
    expect(redeemed.enrollmentId).toBe(old.id);
    expect(await db.enrollment.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({
      status: "ACTIVE",
      source: "ORG_LICENSE",
      orgLicenseId: pool.id,
      expiresAt: pool.endsAt,
    });
    expect((await resolveCourseAccess(learner.id, course.id)).access).toBe(true);
  });

  it("the sign-in hook restores a removed member as MEMBER and never downgrades an admin", async () => {
    const { tenant } = await enterprise();
    const l = await licence(tenant.id);
    const removed = await createUser();
    const admin = await createUser();
    await db.membership.createMany({
      data: [
        { organizationId: tenant.id, userId: removed.id, role: "ADMIN", status: "REMOVED" },
        { organizationId: tenant.id, userId: admin.id, role: "ADMIN", status: "ACTIVE" },
      ],
    });
    await db.licenseSeat.createMany({
      data: [removed, admin].map((u) => ({
        organizationId: tenant.id,
        licenseId: l.id,
        inviteEmail: u.email,
        status: "INVITED" as const,
      })),
    });

    expect(await activateSeatsForUser(removed.id, removed.email)).toBe(1);
    expect(await activateSeatsForUser(admin.id, admin.email)).toBe(1);
    const roles = await db.membership.findMany({
      where: { organizationId: tenant.id, userId: { in: [removed.id, admin.id] } },
      select: { userId: true, role: true, status: true },
    });
    expect(roles.find((m) => m.userId === removed.id)).toMatchObject({
      role: "MEMBER",
      status: "ACTIVE",
    });
    expect(roles.find((m) => m.userId === admin.id)).toMatchObject({
      role: "ADMIN",
      status: "ACTIVE",
    });
  });

  it("revoking the last seat removes the MEMBER it created, but not a higher role", async () => {
    const { tenant } = await enterprise();
    const l = await licence(tenant.id);
    const member = await createUser();
    const admin = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: admin.id, role: "ADMIN", status: "ACTIVE" },
    });
    await db.licenseSeat.createMany({
      data: [member, admin].map((u) => ({
        organizationId: tenant.id,
        licenseId: l.id,
        inviteEmail: u.email,
        status: "INVITED" as const,
      })),
    });
    await activateSeatsForUser(member.id, member.email);
    await activateSeatsForUser(admin.id, admin.email);
    const seats = await db.licenseSeat.findMany({ where: { licenseId: l.id } });

    await db.$transaction(async (tx) => {
      for (const seat of seats) await revokeSeatCore(tx, tenant.id, seat.id);
    });

    const after = await db.membership.findMany({
      where: { organizationId: tenant.id, userId: { in: [member.id, admin.id] } },
      select: { userId: true, role: true, status: true },
    });
    expect(after.find((m) => m.userId === member.id)).toMatchObject({ status: "REMOVED" });
    expect(after.find((m) => m.userId === admin.id)).toMatchObject({
      role: "ADMIN",
      status: "ACTIVE",
    });
  });

  it("importing a credit pool's roster invites the addresses instead of failing", async () => {
    const { tenant } = await enterprise();
    const pool = await licence(tenant.id, {
      kind: "CREDIT_POOL",
      seats: 0,
      contractValueMinor: 1n,
    });
    const result = await importRosterRows(tenant.id, pool.id, [
      { email: "a@example.test" },
      { email: "b@example.test" },
    ]);
    expect(result.invited).toEqual(["a@example.test", "b@example.test"]);
    expect(await db.licenseSeat.count({ where: { licenseId: pool.id } })).toBe(0);
  });
});

/** A paid project order item with a pre-kickoff instance and an assigned mentor. */
async function boughtProject(opts: { sellerEarningsMinor?: bigint } = {}) {
  const { tenant } = await createTenant();
  const learner = await createUser();
  const mentorUser = await createUser();
  const admin = await createUser({ role: "admin" });
  const rubric = await db.rubric.create({ data: { name: "Rubric" } });
  const project = await db.project.create({
    data: {
      organizationId: tenant.id,
      title: "Project",
      slug: `project-${Math.random().toString(36).slice(2, 8)}`,
      tier: "SPRINT",
      summary: "A project",
      brief: "",
      durationWeeksMin: 1,
      durationWeeksMax: 2,
      mentorMinutesBudget: 240,
      rubricId: rubric.id,
    },
  });
  const order = await db.order.create({
    data: {
      userId: learner.id,
      status: "PAID",
      subtotalMinor: 118_000n,
      taxMinor: 18_000n,
      totalMinor: 118_000n,
      billingName: learner.name,
      billingEmail: learner.email,
      paidAt: new Date(),
    },
  });
  const item = await db.orderItem.create({
    data: {
      orderId: order.id,
      itemType: "PROJECT",
      projectId: project.id,
      sellerOrganizationId: tenant.id,
      titleSnapshot: project.title,
      unitAmountMinor: 118_000n,
      taxMinor: 18_000n,
      taxRateBps: 1800,
      totalMinor: 118_000n,
      commissionBpsSnapshot: 1111, // illustrative
      platformFeeMinor: 11_110n,
      sellerEarningsMinor: opts.sellerEarningsMinor ?? 88_890n,
      fulfillmentStatus: "FULFILLED",
    },
  });
  await db.payment.create({
    data: {
      orderId: order.id,
      provider: "RAZORPAY",
      providerOrderRef: `order_${item.id.slice(0, 8)}`,
      providerPaymentRef: `pay_${item.id.slice(0, 8)}`,
      amountMinor: 118_000n,
      currency: "INR",
      status: "CAPTURED",
      capturedAt: new Date(),
    },
  });
  const instance = await db.projectInstance.create({
    data: {
      organizationId: tenant.id,
      projectId: project.id,
      userId: learner.id,
      orderItemId: item.id,
      source: "PURCHASE",
    },
  });
  const profile = await db.mentorProfile.create({
    data: { userId: mentorUser.id, headline: "Mentor", status: "ACTIVE" },
  });
  await db.mentorAssignment.create({
    data: { projectInstanceId: instance.id, mentorProfileId: profile.id },
  });
  return { learner, mentor: mentorUser, admin, item, instance };
}

const pass = (projectInstanceId: string) =>
  finalizeProjectInstance({
    projectInstanceId,
    decision: "PASS",
    summary: "Solid work across every milestone, well defended.",
    finalScore: 90,
  });

describe("project refunds and final verdicts", () => {
  it("a mentor cannot pass a project while the learner's refund is open", async () => {
    const ctx = await boughtProject();
    actAs(ctx.learner);
    expect((await requestRefund({ orderItemId: ctx.item.id }))?.serverError).toBeUndefined();

    actAs(ctx.mentor);
    const result = await pass(ctx.instance.id);
    expect(result?.serverError).toContain("refund open");
    expect(
      (await db.projectInstance.findUniqueOrThrow({ where: { id: ctx.instance.id } })).status,
    ).toBe("PENDING_KICKOFF");
    expect(await db.ledgerTransaction.count({ where: { kind: "MENTOR_FEE" } })).toBe(0);
    expect(await db.projectReview.count({ where: { projectInstanceId: ctx.instance.id } })).toBe(0);
  });

  it("approval re-checks eligibility: a project passed after the request is not refunded", async () => {
    const ctx = await boughtProject();
    actAs(ctx.learner);
    expect((await requestRefund({ orderItemId: ctx.item.id }))?.serverError).toBeUndefined();
    // The verdict raced the request (it read no refund yet).
    await db.projectInstance.update({ where: { id: ctx.instance.id }, data: { status: "PASSED" } });
    const refund = await db.refund.findFirstOrThrow({ where: { orderItemId: ctx.item.id } });

    actAs(ctx.admin);
    const result = await decideRefund({ refundId: refund.id, decision: "APPROVED" });
    expect(result?.serverError).toContain("kicked off or finalised");
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe(
      "REQUESTED",
    );
    expect(fakeProvider.refundCalls).toBe(0);
  });

  it("finalising a refund never overwrites a passed instance", async () => {
    const ctx = await boughtProject();
    await db.projectInstance.update({ where: { id: ctx.instance.id }, data: { status: "PASSED" } });
    const payment = await db.payment.findFirstOrThrow({ where: { orderId: ctx.item.orderId } });
    const refund = await db.refund.create({
      data: {
        paymentId: payment.id,
        orderItemId: ctx.item.id,
        kind: "ITEM",
        amountMinor: ctx.item.totalMinor,
        currency: "INR",
        reason: "PRE_KICKOFF",
        status: "PROCESSING",
        requestedById: ctx.learner.id,
      },
    });
    expect(await finalizeRefund(refund.id, { providerRefundRef: "rfnd_x" })).toBe(true);
    expect(
      (await db.projectInstance.findUniqueOrThrow({ where: { id: ctx.instance.id } })).status,
    ).toBe("PASSED");
  });

  it("the mentor fee is capped at the seller's earnings on the item", async () => {
    const ctx = await boughtProject({ sellerEarningsMinor: 1_000n });
    actAs(ctx.mentor);
    expect((await pass(ctx.instance.id))?.serverError).toBeUndefined();
    const fee = await db.ledgerTransaction.findFirstOrThrow({
      where: { kind: "MENTOR_FEE", projectInstanceId: ctx.instance.id },
      include: { entries: true },
    });
    expect(fee.entries.find((e) => e.direction === "DEBIT")?.amountMinor).toBe(1_000n);
  });

  it("a line discounted to zero is refused with a message, not a constraint error", async () => {
    const ctx = await boughtProject();
    await db.orderItem.update({
      where: { id: ctx.item.id },
      data: { discountMinor: 118_000n, taxMinor: 0n, totalMinor: 0n },
    });
    actAs(ctx.learner);
    const result = await requestRefund({ orderItemId: ctx.item.id });
    expect(result?.serverError).toBe(
      "Nothing was paid for this item, so there is nothing to refund.",
    );
  });
});
