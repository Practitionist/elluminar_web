import { describe, expect, it } from "vitest";

import { decideRefund, requestRefund } from "@/actions/refunds";
import { finalizeProjectRun } from "@/actions/project-work";
import { resolveCourseAccess } from "@/lib/commerce/entitlements";
import { finalizeRefund } from "@/lib/commerce/refunds";
import { handleRazorpaySubscriptionEvent } from "@/lib/commerce/subscriptions";
import { redeemFromCreditPool } from "@/lib/enterprise/credit";
import { activateSeatsForUser, importRosterRows, revokeSeatCore } from "@/lib/enterprise/roster";
import { db } from "@/lib/db";
import { runDailyMaintenance } from "@/lib/maintenance";

import { buy } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import {
  boughtProject,
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  enrol,
  platformShop,
  scoreAll,
  workShown,
  type TestUser,
} from "./support/fixtures";
import { actAs } from "./support/session";

/**
 * Access grants: a learner has one enrollment per course and any number of independent reasons to
 * open it, and ending one reason leaves the others. Also seat membership, credit pools, and
 * refund/verdict ordering for projects.
 */

const DAY = 86_400_000;

/** A grant that ran out yesterday. */
const lapsedGrant = {
  startsAt: new Date(Date.now() - 10 * DAY),
  expiresAt: new Date(Date.now() - DAY),
};

const openGrants = async (enrollmentId: string) =>
  (await db.enrollmentGrant.findMany({ where: { enrollmentId, revokedAt: null } }))
    .map((g) => g.source)
    .sort();

const canOpen = async (user: TestUser, courseId: string) =>
  (await resolveCourseAccess(user.id, courseId)).access;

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
  return item;
}

async function enterprise() {
  const { tenant, owner } = await createTenant({ type: "COMPANY" });
  return { tenant, owner };
}

const licence = (organizationId: string, data: Record<string, unknown> = {}) =>
  db.license.create({
    data: {
      organizationId,
      kind: "CATALOG",
      scopeAll: true,
      seats: 5,
      startsAt: new Date(Date.now() - DAY),
      endsAt: new Date(Date.now() + 30 * DAY),
      status: "ACTIVE",
      activatedAt: new Date(),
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
      mode: "TEST",
      providerSubRef: `sub_${Math.random().toString(36).slice(2, 10)}`,
      status: "ACTIVE",
      currentPeriodStart: new Date(Date.now() - DAY),
      currentPeriodEnd: new Date(Date.now() + 29 * DAY),
    },
  });
}

describe("lazy course access over an existing enrollment", () => {
  it("a licence seat adds its own grant to a row whose access had run out", async () => {
    const seller = await platformShop();
    const { course } = await createCourse(seller.id);
    const { tenant } = await enterprise();
    const learner = await createUser();
    const old = await enrol(learner, course.id, { progressBps: 4000, grant: lapsedGrant });
    const l = await licence(tenant.id);
    await db.licenseSeat.create({
      data: { organizationId: tenant.id, licenseId: l.id, userId: learner.id, status: "ACTIVATED", activatedAt: new Date() },
    });

    const result = await resolveCourseAccess(learner.id, course.id);
    expect(result.enrollment).toMatchObject({ id: old.id, progressBps: 4000 }); // history stays
    const grant = await db.enrollmentGrant.findFirstOrThrow({ where: { licenseId: l.id } });
    expect(grant).toMatchObject({
      enrollmentId: old.id,
      source: "ORG_LICENSE",
      expiresAt: l.endsAt,
    });
    expect(await db.enrollment.count({ where: { userId: learner.id } })).toBe(1);
  });

  it("a course taken off sale opens for nobody new, and stays open for a member who was in it", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const [member, newcomer] = [await createUser(), await createUser()];
    const sub = await liveSubscription(member);
    await liveSubscription(newcomer);
    // The last period ended, and the subscription has been renewed since.
    await enrol(member, course.id, {
      grant: { ...lapsedGrant, source: "SUBSCRIPTION", subscriptionId: sub.id },
    });
    await db.course.update({ where: { id: course.id }, data: { status: "DRAFT" } });
    expect(await canOpen(member, course.id)).toBe(true);
    expect(await canOpen(newcomer, course.id)).toBe(false);
  });

  it("a renewed licence keeps a course taken off sale for who was in it, but never an outside studio's", async () => {
    const { course: ours } = await createCourse((await platformShop()).id);
    const { course: outside } = await createCourse((await createTenant()).tenant.id);
    const { tenant } = await enterprise();
    const [old, renewed] = [
      await licence(tenant.id, {
        startsAt: lapsedGrant.startsAt,
        endsAt: lapsedGrant.expiresAt,
        status: "EXPIRED",
      }),
      await licence(tenant.id),
    ];
    const [student, newcomer] = [await createUser(), await createUser()];
    for (const { id: userId } of [student, newcomer]) {
      await db.licenseSeat.create({
        data: { organizationId: tenant.id, licenseId: renewed.id, userId, status: "ACTIVATED", activatedAt: new Date() },
      });
    }
    for (const course of [ours, outside]) {
      await enrol(student, course.id, {
        grant: { ...lapsedGrant, source: "ORG_LICENSE", licenseId: old.id },
      });
    }
    await db.course.updateMany({ data: { status: "DRAFT" } });
    expect(await canOpen(student, ours.id)).toBe(true);
    expect(await canOpen(newcomer, ours.id)).toBe(false);
    expect(await canOpen(student, outside.id)).toBe(false);
  });

  it("a renewed subscription moves its grant's end instead of adding another", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const sub = await liveSubscription(learner);
    const row = await enrol(learner, course.id, {
      grant: { ...lapsedGrant, source: "SUBSCRIPTION", subscriptionId: sub.id },
    });
    expect(await canOpen(learner, course.id)).toBe(true);
    const grants = await db.enrollmentGrant.findMany({ where: { enrollmentId: row.id } });
    expect(grants).toHaveLength(1);
    expect(grants[0]!.expiresAt!.getTime()).toBeGreaterThan(sub.currentPeriodEnd!.getTime());
  });

  it("concurrent first visits settle on one row and one grant", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    await liveSubscription(learner);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => resolveCourseAccess(learner.id, course.id)),
    );
    expect(results.every((r) => r.access)).toBe(true);
    expect(new Set(results.map((r) => r.enrollment?.id)).size).toBe(1);
    expect(await db.enrollment.count({ where: { userId: learner.id } })).toBe(1);
    expect(await db.enrollmentGrant.count()).toBe(1);
  });
});

describe("each source ends only its own access", () => {
  it("a purchase survives the subscription that also opened the course", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const sub = await liveSubscription(learner);
    const { enrollment } = await resolveCourseAccess(learner.id, course.id);
    await buy(learner, [course.id]);
    expect(await openGrants(enrollment!.id)).toEqual(["PURCHASE", "SUBSCRIPTION"]);

    await handleRazorpaySubscriptionEvent(
      "subscription.cancelled",
      { payload: { subscription: { entity: { id: sub.providerSubRef!, status: "cancelled" } } } },
      "TEST",
    );
    expect(await openGrants(enrollment!.id)).toEqual(["PURCHASE"]);
    expect(await canOpen(learner, course.id)).toBe(true);
  });

  it("refunding a purchase leaves the licence that also opens the course", async () => {
    const { tenant: seller } = await createTenant();
    const { course } = await createCourse(seller.id);
    const { tenant } = await enterprise();
    const l = await licence(tenant.id);
    const learner = await createUser();
    const row = await enrol(learner, course.id, {
      grant: { source: "ORG_LICENSE", licenseId: l.id, expiresAt: l.endsAt },
    });
    const bought = await buy(learner, [course.id]);
    await refundItem(bought.orderId);
    expect(await openGrants(row.id)).toEqual(["ORG_LICENSE"]);
    expect(await canOpen(learner, course.id)).toBe(true);
  });

  it("buying again after a refund restores access, with the old progress", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const first = await buy(learner, [course.id]);
    await db.enrollment.updateMany({ data: { progressBps: 5000 } });
    await refundItem(first.orderId);
    expect(await canOpen(learner, course.id)).toBe(false);

    await buy(learner, [course.id]);
    const { access, enrollment } = await resolveCourseAccess(learner.id, course.id);
    expect(access).toBe(true);
    expect(enrollment!.progressBps).toBe(5000);
    // The refund stays on record beside the new purchase.
    expect(await db.enrollmentGrant.count({ where: { enrollmentId: enrollment!.id } })).toBe(2);
  });

  it("the daily job ends the access of a subscription past its paid period, and only that", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const sub = await liveSubscription(learner);
    const { enrollment } = await resolveCourseAccess(learner.id, course.id);
    await db.enrollmentGrant.create({ data: { enrollmentId: enrollment!.id, source: "FREE" } });
    await db.subscription.update({
      where: { id: sub.id },
      data: { status: "PAST_DUE", currentPeriodEnd: new Date(Date.now() - DAY) },
    });
    const { results, failedSteps } = await runDailyMaintenance();
    expect(failedSteps).toEqual([]);
    expect(results.subscriptionGrantsRevoked).toBe(1);
    expect(await openGrants(enrollment!.id)).toEqual(["FREE"]);
  });
});

describe("seats, membership and credit pools", () => {
  it("a member with a seat can redeem from the pool", async () => {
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

    await db.membership.create({
      data: { organizationId: tenant.id, userId: learner.id, role: "ORG_STUDENT" },
    });
    await importRosterRows(tenant.id, seats.id, [{ email: learner.email }]);
    expect(await activateSeatsForUser(learner.id, learner.email)).toBe(1);

    // Access that ran out is what the pool pays to bring back.
    const old = await enrol(learner, course.id, { grant: lapsedGrant });
    const redeem = () =>
      redeemFromCreditPool({
        licenseId: pool.id,
        userId: learner.id,
        itemType: "COURSE",
        courseId: course.id,
      });
    // The contract value is a promise. Nothing has been received, so nothing can be spent.
    await expect(redeem()).rejects.toThrow("Insufficient pool balance");
    await db.payment.create({
      data: {
        licenseId: pool.id,
        provider: "MANUAL",
        providerPaymentRef: "UTR-POOL",
        amountMinor: 49_999n,
        status: "CAPTURED",
        capturedAt: new Date(),
      },
    });
    await expect(redeem()).rejects.toThrow("Insufficient pool balance"); // one paisa short
    await db.license.update({ where: { id: pool.id }, data: { creditAllowanceMinor: 1n } });

    const redeemed = await redeem();
    expect(redeemed.enrollmentId).toBe(old.id);
    expect(await canOpen(learner, course.id)).toBe(true);
    expect(
      await db.enrollmentGrant.findFirstOrThrow({ where: { licenseId: pool.id } }),
    ).toMatchObject({ enrollmentId: old.id, source: "ORG_LICENSE", expiresAt: pool.endsAt });
  });

  it("an item with no price is refused by the pool with a message, and nothing is granted", async () => {
    const { tenant: seller } = await createTenant();
    const { course } = await createCourse(seller.id, { priceMinor: 0n });
    const { tenant } = await enterprise();
    const learner = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: learner.id, role: "ORG_STUDENT" },
    });
    const pool = await licence(tenant.id, {
      kind: "CREDIT_POOL",
      scopeAll: false,
      seats: 0,
      creditAllowanceMinor: 1_000n,
    });
    await expect(
      redeemFromCreditPool({
        licenseId: pool.id,
        userId: learner.id,
        itemType: "COURSE",
        courseId: course.id,
      }),
    ).rejects.toThrow("has no price");
    expect(await db.poolRedemption.count()).toBe(0);
    expect(await db.enrollment.count({ where: { userId: learner.id } })).toBe(0);
  });

  it("the pool pays only for a listed item of another, approved organization", async () => {
    const { tenant: seller, owner } = await createTenant();
    const { course } = await createCourse(seller.id, { priceMinor: 50_000n });
    const { project } = await createProjectRun({
      organizationId: seller.id,
      learnerId: (await createUser()).id,
    });
    await db.price.create({
      data: { itemType: "PROJECT", projectId: project.id, amountMinor: 118_000n },
    });
    const { tenant: buyer, owner: learner } = await enterprise();
    const poolOf = (organizationId: string) =>
      licence(organizationId, {
        kind: "CREDIT_POOL",
        scopeAll: false,
        seats: 0,
        creditAllowanceMinor: 1_000_000n,
      });
    const pool = await poolOf(buyer.id);
    const redeem = (licenseId: string, userId: string) => [
      () => redeemFromCreditPool({ licenseId, userId, itemType: "COURSE", courseId: course.id }),
      () => redeemFromCreditPool({ licenseId, userId, itemType: "PROJECT", projectId: project.id }),
    ];

    await db.organization.update({ where: { id: seller.id }, data: { status: "SUSPENDED" } });
    for (const attempt of redeem(pool.id, learner.id)) {
      await expect(attempt()).rejects.toThrow("unavailable");
    }
    await db.organization.update({ where: { id: seller.id }, data: { status: "APPROVED" } });
    const own = await poolOf(seller.id);
    for (const attempt of redeem(own.id, owner.id)) {
      await expect(attempt()).rejects.toThrow("your organisation's own");
    }
    expect(await db.poolRedemption.count()).toBe(0);

    await redeem(pool.id, learner.id)[0]!();
    expect(await db.poolRedemption.count()).toBe(1);
  });

  it("a seat never brings a removed member back, and leaves an admin's role alone", async () => {
    const { tenant } = await enterprise();
    const l = await licence(tenant.id);
    const removed = await createUser();
    const admin = await createUser();
    await db.membership.createMany({
      data: [
        { organizationId: tenant.id, userId: removed.id, role: "ORG_ADMIN", status: "REMOVED" },
        { organizationId: tenant.id, userId: admin.id, role: "ORG_ADMIN", status: "ACTIVE" },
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

    expect(await activateSeatsForUser(removed.id, removed.email)).toBe(0);
    expect(await activateSeatsForUser(admin.id, admin.email)).toBe(1);
    const roles = await db.membership.findMany({
      where: { organizationId: tenant.id, userId: { in: [removed.id, admin.id] } },
      select: { userId: true, role: true, status: true },
    });
    expect(roles.find((m) => m.userId === removed.id)).toMatchObject({ status: "REMOVED" });
    expect(roles.find((m) => m.userId === admin.id)).toMatchObject({
      role: "ORG_ADMIN",
      status: "ACTIVE",
    });
  });

  it("revoking the last seat ends a plain membership, but not a higher role", async () => {
    const { tenant } = await enterprise();
    const l = await licence(tenant.id);
    const member = await createUser();
    const admin = await createUser();
    await db.membership.createMany({
      data: [
        { organizationId: tenant.id, userId: member.id, role: "ORG_STUDENT", status: "ACTIVE" },
        { organizationId: tenant.id, userId: admin.id, role: "ORG_ADMIN", status: "ACTIVE" },
      ],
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
      role: "ORG_ADMIN",
      status: "ACTIVE",
    });
  });

  it("importing a credit pool's roster invites the addresses instead of failing", async () => {
    const { tenant } = await enterprise();
    const pool = await licence(tenant.id, {
      kind: "CREDIT_POOL",
      scopeAll: false,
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

const pass = async (projectRunId: string) =>
  finalizeProjectRun({
    projectRunId,
    decision: "PASS",
    summary: "Solid work across every milestone, well defended.",
    scores: await scoreAll(projectRunId, 90),
    stepSubmissionIds: await workShown(projectRunId),
  });

describe("project refunds and final verdicts", () => {
  it("a mentor cannot pass a project while the learner's refund is open", async () => {
    const ctx = await boughtProject();
    actAs(ctx.learner);
    expect((await requestRefund({ orderItemId: ctx.item.id }))?.serverError).toBeUndefined();

    actAs(ctx.mentor);
    const result = await pass(ctx.projectRun.id);
    expect(result?.serverError).toContain("refund open");
    expect(
      (await db.projectRun.findUniqueOrThrow({ where: { id: ctx.projectRun.id } })).status,
    ).toBe("PENDING_KICKOFF");
    expect(await db.ledgerTransaction.count({ where: { kind: "MENTOR_FEE" } })).toBe(0);
    expect(await db.projectReview.count({ where: { projectRunId: ctx.projectRun.id } })).toBe(0);
  });

  it("approval re-checks eligibility: a project passed after the request is not refunded", async () => {
    const ctx = await boughtProject();
    actAs(ctx.learner);
    expect((await requestRefund({ orderItemId: ctx.item.id }))?.serverError).toBeUndefined();
    // The verdict raced the request (it read no refund yet).
    await db.projectRun.update({
      where: { id: ctx.projectRun.id },
      data: { status: "PASSED", completedAt: new Date(), finalScoreBps: 8000 },
    });
    const refund = await db.refund.findFirstOrThrow({ where: { orderItemId: ctx.item.id } });

    actAs(ctx.admin);
    const result = await decideRefund({ refundId: refund.id, decision: "APPROVED" });
    expect(result?.serverError).toContain("kicked off or finalised");
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe(
      "REQUESTED",
    );
    expect(fakeProvider.refundCalls).toBe(0);
  });

  it("finalising a refund never overwrites a passed run", async () => {
    const ctx = await boughtProject();
    await db.projectRun.update({
      where: { id: ctx.projectRun.id },
      data: { status: "PASSED", completedAt: new Date(), finalScoreBps: 8000 },
    });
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
      (await db.projectRun.findUniqueOrThrow({ where: { id: ctx.projectRun.id } })).status,
    ).toBe("PASSED");
  });

  it("a line discounted to zero is refused with a message, not a constraint error", async () => {
    const ctx = await boughtProject();
    await db.orderItem.update({
      where: { id: ctx.item.id },
      data: {
        discountMinor: 118_000n,
        taxMinor: 0n,
        totalMinor: 0n,
        platformFeeMinor: 0n,
        sellerEarningsMinor: 0n,
      },
    });
    actAs(ctx.learner);
    const result = await requestRefund({ orderItemId: ctx.item.id });
    expect(result?.serverError).toBe(
      "Nothing was paid for this item, so there is nothing to refund.",
    );
  });
});
