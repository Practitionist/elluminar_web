import * as Sentry from "@sentry/nextjs";
import { describe, expect, it } from "vitest";

import { addToCart } from "@/actions/cart";
import { createCheckout } from "@/actions/checkout";
import {
  assignMentorToRun,
  cancelKickoff,
  markMentorUnavailable,
  replaceMentor,
  vetMentor,
  withdrawRun,
} from "@/actions/mentor";
import { redeemFromPool } from "@/actions/org-catalog";
import { addProgramItem, bulkEnrollSeats } from "@/actions/program";
import {
  finalizeProjectRun,
  reviewStepSubmission,
  submitStep,
} from "@/actions/project-work";
import { setProjectPrice } from "@/actions/projects";
import { decideRefund, requestRefund } from "@/actions/refunds";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { runDailyMaintenance } from "@/lib/maintenance";
import { resetThrottleForTests } from "@/lib/observability/throttled-capture";

import { deliverWebhook } from "./support/checkout";
import {
  boughtProject,
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  createVersion,
  makePlatform,
  scoreAll,
  workShown,
  TEST_FEES,
  TEST_SETTINGS,
} from "./support/fixtures";
import { actAs } from "./support/session";

/**
 * Project runs: what may be bought, who may mentor, what happens when a mentor is lost, and that a
 * verdict, a submission, an assignment and a refund arriving together leave one consistent state.
 */

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
const daysAhead = (days: number) => new Date(Date.now() + days * DAY);

const reload = (id: string) => db.projectRun.findUniqueOrThrow({ where: { id } });
const openReviews = (projectRunId: string) =>
  db.projectReview.count({
    where: { projectRunId, status: { in: ["PENDING", "IN_PROGRESS"] } },
  });
const audited = (action: string, entityId: string) =>
  db.auditLog.findMany({ where: { action, entityId }, include: { changes: true } });

async function newMentor(over: Partial<Prisma.MentorProfileUncheckedCreateInput> = {}) {
  const user = await createUser();
  const profile = await db.mentorProfile.create({
    data: { userId: user.id, headline: "Mentor", status: "ACTIVE", ...over },
  });
  return { user, profile };
}

/** A run bought by the learner, kicked off ten days ago, with its mentor assigned. */
const startedRun = (
  run: Partial<Prisma.ProjectRunUncheckedCreateInput> = {},
  version?: { includedReviews: number },
) =>
  boughtProject({
    version,
    run: {
      status: "IN_PROGRESS",
      startedAt: daysAgo(12),
      mentorKickoffAt: daysAgo(10),
      dueAt: daysAhead(4),
      ...run,
    },
  });
type Run = Awaited<ReturnType<typeof startedRun>>;

const submit = (ctx: Run) => {
  actAs(ctx.learner);
  return submitStep({
    projectRunId: ctx.projectRun.id,
    projectStepId: ctx.projectStep.id,
    notes: "Here is my work.",
  });
};
const verdict = async (
  ctx: Run,
  decision: "PASS" | "FAIL",
  given?: Awaited<ReturnType<typeof scoreAll>>,
  shown?: string[],
) => {
  const scores = given ?? (await scoreAll(ctx.projectRun.id, 70));
  const stepSubmissionIds = shown ?? (await workShown(ctx.projectRun.id));
  actAs(ctx.mentor);
  return finalizeProjectRun({
    projectRunId: ctx.projectRun.id,
    decision,
    summary: "Reviewed every milestone against the rubric.",
    scores,
    stepSubmissionIds,
  });
};
async function review(ctx: Run, decision: "APPROVED" | "CHANGES_REQUESTED") {
  const open = await db.projectReview.findFirstOrThrow({
    where: { projectRunId: ctx.projectRun.id, status: "PENDING" },
  });
  actAs(ctx.mentor);
  const result = await reviewStepSubmission({
    projectReviewId: open.id,
    decision,
    summary: "Read it end to end against the rubric.",
  });
  expect(result?.serverError).toBeUndefined();
}
/** Moves the start of a vacancy into the past. */
const ageVacancy = (ctx: { assignment: { id: string } }, since: Date) =>
  db.mentorAssignment.update({ where: { id: ctx.assignment.id }, data: { unassignedAt: since } });

const askRefund = (ctx: Run) => {
  actAs(ctx.learner);
  return requestRefund({ orderItemId: ctx.item.id });
};
async function approveRefund(ctx: Run) {
  const refund = await db.refund.findFirstOrThrow({ where: { orderItemId: ctx.item.id } });
  actAs(ctx.admin);
  return { refund, result: await decideRefund({ refundId: refund.id, decision: "APPROVED" }) };
}

/** A published project with a list price, as the catalogue would sell it. */
async function onSale(over: { tier: "SPRINT" | "CAPSTONE"; defenseRequired?: boolean }) {
  const { tenant } = await createTenant();
  const { project } = await createProjectRun({
    organizationId: tenant.id,
    learnerId: (await createUser()).id,
    ...over,
  });
  await db.product.update({ where: { id: project.id }, data: { status: "PUBLISHED" } });
  await db.price.create({
    data: { productType: "PROJECT", productId: project.id, amountMinor: 118_000n },
  });
  return project;
}

const COMING_SOON = "coming soon";

describe("a project that needs a live defense", () => {
  const needsDefense = [{ tier: "CAPSTONE" }, { tier: "SPRINT", defenseRequired: true }] as const;

  it.each(needsDefense)("cannot be bought: $tier", async (kind) => {
    const project = await onSale(kind);
    const buyer = await createUser();
    actAs(buyer);
    const added = await addToCart({ itemType: "PROJECT", projectId: project.id });
    expect(added?.serverError).toContain(COMING_SOON);

    // A cart that already held it.
    await db.cart.create({
      data: {
        userId: buyer.id,
        items: { create: { productType: "PROJECT", productId: project.id } },
      },
    });
    const checkout = await createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode });
    expect(checkout?.serverError).toContain(COMING_SOON);
    expect(await db.order.count()).toBe(0);
  });

  it("cannot be redeemed from a credit pool", async () => {
    const project = await onSale({ tier: "CAPSTONE" });
    const { tenant } = await createTenant({ type: "COMPANY" });
    const member = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: member.id, role: "ORG_STUDENT" },
    });
    const pool = await db.license.create({
      data: {
        organizationId: tenant.id,
        kind: "CREDIT_POOL",
        seats: 0,
        startsAt: daysAgo(1),
        endsAt: daysAhead(30),
        status: "ACTIVE",
        activatedAt: new Date(),
        creditAllowanceMinor: 1_000_000n,
      },
    });
    actAs(member);
    const redeem = (projectId: string) =>
      redeemFromPool({ licenseId: pool.id, itemType: "PROJECT", projectId });
    expect((await redeem(project.id))?.serverError).toContain(COMING_SOON);
    expect(await db.poolRedemption.count()).toBe(0);
    expect(await db.projectRun.count({ where: { userId: member.id } })).toBe(0);

    const sprint = await onSale({ tier: "SPRINT" });
    // The version on sale, and not the draft its author is writing.
    const onSaleNow = await db.projectVersion.findFirstOrThrow({ where: { projectId: sprint.id } });
    await createVersion(sprint, { rubricId: onSaleNow.rubricId, steps: [] }, { approve: false });
    expect((await redeem(sprint.id))?.serverError).toBeUndefined();
    expect(
      await db.projectRun.findFirstOrThrow({ where: { userId: member.id } }),
    ).toMatchObject({ projectVersionId: onSaleNow.id });
  });

  it("cannot be added to a programme, and an existing programme gives everything else", async () => {
    const project = await onSale({ tier: "CAPSTONE" });
    await makePlatform(project.organizationId);
    const { course } = await createCourse(project.organizationId);
    const { tenant, owner } = await createTenant({ type: "COMPANY" });
    const program = await db.program.create({
      data: { organizationId: tenant.id, title: "Programme", slug: "programme" },
    });
    actAs(owner);
    const attached = await addProgramItem({
      tenantSlug: tenant.slug,
      programId: program.id,
      itemType: "PROJECT",
      projectId: project.id,
      required: true,
    });
    expect(attached?.serverError).toContain(COMING_SOON);
    expect(await db.programItem.count()).toBe(0);

    await db.programItem.createMany({
      data: [
        { productType: "COURSE" as const, productId: course.id },
        { productType: "PROJECT" as const, productId: project.id },
      ].map((item, position) => ({
        ...item,
        position,
        organizationId: tenant.id,
        programId: program.id,
      })),
    });
    const cohort = await db.programGroup.create({
      data: { organizationId: tenant.id, programId: program.id, name: "C1", status: "OPEN" },
    });
    const license = await db.license.create({
      data: {
        organizationId: tenant.id,
        kind: "PROGRAM",
        programId: program.id,
        seats: 5,
        startsAt: daysAgo(1),
        endsAt: daysAhead(30),
        status: "ACTIVE",
        activatedAt: new Date(),
      },
    });
    const learner = await createUser();
    const seat = await db.licenseSeat.create({
      data: {
        organizationId: tenant.id,
        licenseId: license.id,
        userId: learner.id,
        status: "ACTIVATED",
        activatedAt: new Date(),
      },
    });
    const enrolled = await bulkEnrollSeats({
      tenantSlug: tenant.slug,
      programGroupId: cohort.id,
      seatIds: [seat.id],
    });
    expect(enrolled?.data).toEqual({
      enrolled: 1,
      comingSoon: [project.title],
      runsUsedUp: [],
    });
    expect(await db.enrollment.count({ where: { userId: learner.id } })).toBe(1);
    expect(await db.projectRun.count({ where: { userId: learner.id } })).toBe(0);
  });
});

describe("a mentor level without a price", () => {
  it("is refused at the cart and at checkout, never charged at the base price", async () => {
    const project = await onSale({ tier: "SPRINT" });
    const buyer = await createUser();
    actAs(buyer);
    const line = { itemType: "PROJECT", projectId: project.id, mentorLevel: "PRINCIPAL" } as const;
    expect((await addToCart(line))?.serverError).toContain("no price at that mentor level");

    await db.cart.create({ data: { userId: buyer.id, items: { create: { productType: "PROJECT", productId: project.id, mentorLevel: "PRINCIPAL" } } } });
    const refused = await createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode });
    expect(refused?.serverError).toContain("no price at that mentor level");
    expect(await db.order.count()).toBe(0);

    await db.cartItem.updateMany({ data: { mentorLevel: null } });
    const bought = await createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode });
    expect(bought?.serverError).toBeUndefined();
  });
});

describe("a price below what the project's reviews can cost", () => {
  // Two reviews included: one of a step and the final marking.
  const BUDGET = TEST_FEES.checkpointFeeMinor + TEST_FEES.finalFeeMinor;
  const gross = (net: bigint) => (net * BigInt(10_000 + TEST_SETTINGS.gstRateBps)) / 10_000n;
  const TOO_LOW = "can't be bought at this price";

  async function priced(amountMinor: bigint) {
    const project = await onSale({ tier: "SPRINT" });
    await db.price.updateMany({ where: { productId: project.id }, data: { amountMinor } });
    return project;
  }
  async function holding(projectId: string) {
    const buyer = await createUser();
    await db.cart.create({
      data: { userId: buyer.id, items: { create: { productType: "PROJECT", productId: projectId } } },
    });
    actAs(buyer);
    return buyer;
  }
  const checkout = (couponCode?: string) =>
    createCheckout({ couponCode, billingStateCode: TEST_SETTINGS.sellerStateCode });

  it("is refused at the cart and at checkout; one paisa of net makes the difference", async () => {
    const enough = await priced(gross(BUDGET));
    await holding(enough.id);
    expect((await checkout())?.serverError).toBeUndefined();

    const low = await priced(gross(BUDGET) - 2n);
    await holding(low.id);
    expect((await addToCart({ itemType: "PROJECT", projectId: low.id }))?.serverError).toContain(
      TOO_LOW,
    );
    expect((await checkout())?.serverError).toContain(TOO_LOW);
    expect(await db.order.count()).toBe(1);
  });

  it("counts discounts, so a coupon cannot take it there", async () => {
    await db.coupon.create({
      data: { code: "FREE100", name: "All off", discountType: "PERCENT", percentBps: 10_000 },
    });
    const project = await onSale({ tier: "SPRINT" });
    await holding(project.id);
    expect((await checkout("FREE100"))?.serverError).toContain("with that coupon");
    expect(await db.order.count()).toBe(0);
    expect((await checkout())?.serverError).toBeUndefined();
  });

  it("is refused, and staff are told, when a fee rate is missing", async () => {
    resetThrottleForTests();
    const project = await onSale({ tier: "SPRINT" });
    await db.mentorFeeRate.deleteMany({ where: { reviewKind: "MENTOR_FINAL" } });
    await holding(project.id);
    expect((await checkout())?.serverError).toContain(TOO_LOW);
    expect(Sentry.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ name: "MentorFeeRateMissingError" }),
      expect.objectContaining({ tags: expect.objectContaining({ area: "pricing" }) }),
    );
  });

  it("cannot be set in the studio, and the message names no fee", async () => {
    const project = await onSale({ tier: "SPRINT" });
    const { memberships, slug } = await db.organization.findUniqueOrThrow({
      where: { id: project.organizationId },
      include: {
        memberships: { include: { user: { select: { id: true, email: true, name: true } } } },
      },
    });
    actAs(memberships[0]!.user);
    const set = (amountRupees: number) =>
      setProjectPrice({ tenantSlug: slug, projectId: project.id, amountRupees });
    for (const rupees of [0, 1]) {
      const refused = (await set(rupees))?.serverError;
      expect(refused).toContain("too low for this project");
      expect(refused).not.toMatch(/\d/);
    }
    expect((await db.price.findFirstOrThrow({ where: { productId: project.id } })).amountMinor).toBe(
      118_000n,
    );
    expect((await set(1_000))?.serverError).toBeUndefined();
  });
});

describe("assigning a mentor", () => {
  /** A run waiting for its first mentor. */
  async function waiting(run: Partial<Prisma.ProjectRunUncheckedCreateInput> = {}) {
    const ctx = await boughtProject({ run });
    await db.mentorAssignment.deleteMany({ where: { projectRunId: ctx.projectRun.id } });
    return ctx;
  }
  const assign = (projectRunId: string, mentorProfileId: string) =>
    assignMentorToRun({ projectRunId, mentorProfileId, kickoffAt: daysAhead(2) });

  it("two assignments cannot both take a mentor's last place", async () => {
    const [a, b] = [await waiting(), await waiting()];
    const { profile } = await newMentor({ maxActiveRuns: 1 });
    actAs(a.admin);
    const results = await Promise.all([
      assign(a.projectRun.id, profile.id),
      assign(b.projectRun.id, profile.id),
    ]);
    expect(results.filter((r) => r?.serverError === "Mentor is at capacity.")).toHaveLength(1);
    expect(await db.mentorAssignment.count({ where: { mentorProfileId: profile.id } })).toBe(1);
  });

  it("finished runs do not use up capacity", async () => {
    const done = await startedRun({ status: "PASSED", completedAt: new Date() });
    await db.mentorProfile.update({
      where: { id: done.profile.id },
      data: { maxActiveRuns: 1 },
    });
    const next = await waiting();
    actAs(next.admin);
    expect((await assign(next.projectRun.id, done.profile.id))?.serverError).toBeUndefined();
  });

  it("refuses the learner and a level below the one paid for, and writes the audit log", async () => {
    const ctx = await waiting({ requestedMentorLevel: "SENIOR" });
    const self = await db.mentorProfile.create({
      data: { userId: ctx.learner.id, headline: "Me", status: "ACTIVE", level: "PRINCIPAL" },
    });
    const associate = await newMentor();
    const senior = await newMentor({ level: "SENIOR" });
    actAs(ctx.admin);
    expect((await assign(ctx.projectRun.id, self.id))?.serverError).toContain("own project");
    expect((await assign(ctx.projectRun.id, associate.profile.id))?.serverError).toContain("senior");
    expect((await reload(ctx.projectRun.id)).status).toBe("PENDING_KICKOFF");

    expect((await assign(ctx.projectRun.id, senior.profile.id))?.serverError).toBeUndefined();
    const [entry] = await audited("project.mentor.assigned", ctx.projectRun.id);
    expect(entry).toMatchObject({ actorId: ctx.admin.id, actorKind: "ADMIN" });
    expect(entry!.changes).toContainEqual(
      expect.objectContaining({ field: "mentorProfileId", after: senior.profile.id }),
    );
  });
});

describe("a mentor is lost", () => {
  /** One checkpoint reviewed and paid, a second attempt waiting. */
  async function midway() {
    const ctx = await startedRun({}, { includedReviews: 3 });
    await submit(ctx);
    await review(ctx, "CHANGES_REQUESTED");
    expect((await submit(ctx))?.serverError).toBeUndefined();
    return ctx;
  }

  it("a new mentor takes the open review and the days lost; finished work and fees stay", async () => {
    const ctx = await midway();
    const next = await newMentor();
    actAs(ctx.admin);
    const id = ctx.projectRun.id;
    expect(
      (await markMentorUnavailable({ projectRunId: id, reason: "UNAVAILABLE" }))?.serverError,
    ).toBeUndefined();
    const waiting = await db.projectReview.findFirstOrThrow({
      where: { projectRunId: id, status: "PENDING" },
    });
    expect(waiting).toMatchObject({ reviewerId: null, mentorAssignmentId: null });
    // The mentor who left can decide nothing more.
    expect((await verdict(ctx, "FAIL"))?.serverError).toContain("not the mentor");

    await ageVacancy(ctx, daysAgo(2.5));
    actAs(ctx.admin);
    const replaced = await replaceMentor({
      projectRunId: id,
      mentorProfileId: next.profile.id,
    });
    expect(replaced?.serverError).toBeUndefined();

    const run = await reload(id);
    expect(run.status).toBe("IN_REVIEW");
    expect(run.dueAt!.getTime() - ctx.projectRun.dueAt!.getTime()).toBe(3 * DAY);
    const assignment = await db.mentorAssignment.findFirstOrThrow({
      where: { projectRunId: id, unassignedAt: null },
    });
    expect(assignment).toMatchObject({
      mentorProfileId: next.profile.id,
      checkpointFeeMinor: TEST_FEES.checkpointFeeMinor,
      defenseFeeMinor: null,
    });
    const moved = await db.projectReview.findUniqueOrThrow({ where: { id: waiting.id } });
    expect(moved).toMatchObject({ reviewerId: next.user.id, mentorAssignmentId: assignment.id });
    expect(moved.dueAt!.getTime()).toBeGreaterThan(Date.now());

    const done = await db.projectReview.findMany({
      where: { projectRunId: id, status: "COMPLETED" },
    });
    expect(done).toEqual([
      expect.objectContaining({
        reviewerId: ctx.mentor.id,
        mentorAssignmentId: ctx.assignment.id,
      }),
    ]);
    expect(await db.ledgerTransaction.count({ where: { kind: "MENTOR_FEE" } })).toBe(1);
    expect(await audited("project.mentor.unassigned", id)).toHaveLength(1);
    expect(await audited("project.mentor.replaced", id)).toHaveLength(1);
    const told = async (userId: string) =>
      (await db.notification.findMany({ where: { userId } })).map((n) => n.title);
    expect(await told(ctx.learner.id)).toEqual(
      expect.arrayContaining(["Your mentor is no longer available", "You have a new mentor"]),
    );
    expect(await told(ctx.mentor.id)).toContain("You're no longer the mentor on a project");
    expect(await told(next.user.id)).toContain("New project assignment");
  });

  it("a review sent while the mentor is replaced lands on exactly one side", async () => {
    const ctx = await midway();
    const next = await newMentor();
    const open = await db.projectReview.findFirstOrThrow({
      where: { projectRunId: ctx.projectRun.id, status: "PENDING" },
    });
    actAs(ctx.mentor);
    const reviewing = reviewStepSubmission({
      projectReviewId: open.id,
      decision: "APPROVED",
      summary: "Read it end to end against the rubric.",
    });
    // `actAs` is process-wide, so the second caller is set once the first has read its session.
    await new Promise((resolve) => setTimeout(resolve, 5));
    actAs(ctx.admin);
    const [, replaced] = await Promise.all([
      reviewing,
      replaceMentor({
        projectRunId: ctx.projectRun.id,
        mentorProfileId: next.profile.id,
        reason: "OTHER",
      }),
    ]);
    expect(replaced?.serverError).toBeUndefined();
    const after = await db.projectReview.findUniqueOrThrow({ where: { id: open.id } });
    const mine = after.status === "COMPLETED";
    expect(after.reviewerId).toBe(mine ? ctx.mentor.id : next.user.id);
    expect(await db.ledgerTransaction.count({ where: { kind: "MENTOR_FEE" } })).toBe(mine ? 2 : 1);
  });

  it("suspending a mentor empties their unfinished runs and is audited", async () => {
    const ctx = await startedRun();
    actAs(ctx.admin);
    const suspended = await vetMentor({ mentorProfileId: ctx.profile.id, decision: "SUSPENDED" });
    expect(suspended?.serverError).toBeUndefined();
    expect(
      await db.mentorAssignment.count({
        where: { projectRunId: ctx.projectRun.id, unassignedAt: null },
      }),
    ).toBe(0);
    const [entry] = await audited("mentor.vetted", ctx.profile.id);
    expect(entry!.changes).toContainEqual(
      expect.objectContaining({ field: "status", before: "ACTIVE", after: "SUSPENDED" }),
    );
    expect(await audited("project.mentor.unassigned", ctx.projectRun.id)).toHaveLength(1);
  });

  it("before the kickoff was held, the new mentor needs a new time and the refund stays free", async () => {
    const ctx = await startedRun({ mentorKickoffAt: daysAgo(1), dueAt: daysAhead(13) });
    await ageVacancy(ctx, daysAgo(3));
    const next = await newMentor();
    const replace = (kickoffAt?: Date) => {
      actAs(ctx.admin);
      return replaceMentor({
        projectRunId: ctx.projectRun.id,
        mentorProfileId: next.profile.id,
        kickoffAt,
      });
    };
    expect((await replace())?.serverError).toContain("new kickoff time");
    const kickoffAt = daysAhead(5);
    expect((await replace(kickoffAt))?.serverError).toBeUndefined();
    const run = await reload(ctx.projectRun.id);
    expect(run.mentorKickoffAt).toEqual(kickoffAt);
    expect(run.dueAt).toEqual(new Date(kickoffAt.getTime() + 14 * DAY));
    expect((await askRefund(ctx))?.serverError).toBeUndefined();
  });
});

describe("the refund of a project", () => {
  it("is full until the kickoff time, also after a mentor is assigned, and half after it", async () => {
    const before = await startedRun({ mentorKickoffAt: daysAhead(1) });
    expect((await askRefund(before))?.serverError).toBeUndefined();
    // Asked in time: staff deciding after the kickoff does not take it away.
    await db.refund.updateMany({ data: { createdAt: daysAgo(2) } });
    await db.projectRun.update({
      where: { id: before.projectRun.id },
      data: { mentorKickoffAt: daysAgo(1) },
    });
    expect((await approveRefund(before)).result?.serverError).toBeUndefined();
    expect((await reload(before.projectRun.id)).status).toBe("REFUNDED");

    const after = await startedRun();
    expect((await askRefund(after))?.serverError).toBeUndefined();
    expect(
      await db.refund.findFirstOrThrow({ where: { orderItemId: after.item.id } }),
    ).toMatchObject({ amountMinor: after.item.totalMinor / 2n, kind: "PARTIAL" });
  });

  it("approval refuses a full refund asked for after the kickoff", async () => {
    const ctx = await startedRun({ mentorKickoffAt: daysAhead(1) });
    await askRefund(ctx);
    await db.projectRun.update({
      where: { id: ctx.projectRun.id },
      data: { mentorKickoffAt: daysAgo(1) },
    });
    const { refund, result } = await approveRefund(ctx);
    expect(result?.serverError).toContain("kicked off or finalised");
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe(
      "REQUESTED",
    );
  });

  it("opens after 7 days without a mentor: full amount back, earned fees stay paid", async () => {
    const ctx = await startedRun();
    await submit(ctx);
    await review(ctx, "CHANGES_REQUESTED");
    actAs(ctx.admin);
    await markMentorUnavailable({ projectRunId: ctx.projectRun.id, reason: "UNRESPONSIVE" });
    await ageVacancy(ctx, daysAgo(6.9));
    expect((await askRefund(ctx))?.serverError).toContain("no mentor for 7 days");

    await ageVacancy(ctx, daysAgo(7.1));
    expect((await askRefund(ctx))?.serverError).toBeUndefined();
    // Nothing moves while it is open.
    const next = await newMentor();
    actAs(ctx.admin);
    const replaced = await replaceMentor({
      projectRunId: ctx.projectRun.id,
      mentorProfileId: next.profile.id,
    });
    expect(replaced?.serverError).toContain("refund open");
    expect((await submit(ctx))?.serverError).toContain("refund open");

    const { refund, result } = await approveRefund(ctx);
    expect(result?.serverError).toBeUndefined();
    expect(refund).toMatchObject({ amountMinor: ctx.item.totalMinor, reason: "OTHER" });
    expect(refund.note).toContain("No mentor for 7 days");
    expect((await reload(ctx.projectRun.id)).status).toBe("REFUNDED");
    expect(await openReviews(ctx.projectRun.id)).toBe(0);
    expect(await db.ledgerTransaction.count({ where: { kind: "MENTOR_FEE" } })).toBe(1);
    // The fee stands: nothing was taken back from a mentor.
    const taken = { direction: "DEBIT" as const, account: { ownerKind: "MENTOR" as const } };
    expect(await db.ledgerEntry.count({ where: taken })).toBe(0);
    expect(await db.ledgerTransaction.count({ where: { refundId: refund.id } })).toBe(1);
  });

  it("that fails at the bank afterwards brings the run back as one that needs a mentor", async () => {
    const ctx = await startedRun();
    await ageVacancy(ctx, daysAgo(8));
    await askRefund(ctx);
    const { refund } = await approveRefund(ctx);
    expect((await reload(ctx.projectRun.id)).status).toBe("REFUNDED");
    const { providerRefundRef } = await db.refund.findUniqueOrThrow({ where: { id: refund.id } });
    const response = await deliverWebhook(
      {
        event: "refund.failed",
        payload: {
          refund: {
            entity: {
              id: providerRefundRef,
              payment_id: `pay_${ctx.item.id}`,
              status: "failed",
              notes: { refundId: refund.id },
            },
          },
        },
      },
      "evt_project_refund_failed",
    );
    expect(response.status).toBe(200);
    expect((await reload(ctx.projectRun.id)).status).toBe("IN_PROGRESS");
    expect((await runDailyMaintenance()).results).toMatchObject({ runsWithoutMentor: 1 });
  });

  it("that fails at the bank after a cancelled kickoff brings the run back as started", async () => {
    const ctx = await startedRun({ mentorKickoffAt: daysAhead(3) });
    const { startedAt, mentorKickoffAt } = await reload(ctx.projectRun.id);
    actAs(ctx.admin);
    const cancelled = await cancelKickoff({
      projectRunId: ctx.projectRun.id,
      kickoffAt: mentorKickoffAt!,
    });
    expect(cancelled?.serverError).toBeUndefined();
    expect((await askRefund(ctx))?.serverError).toBeUndefined();
    const { refund } = await approveRefund(ctx);
    expect((await reload(ctx.projectRun.id)).status).toBe("REFUNDED");
    const { providerRefundRef } = await db.refund.findUniqueOrThrow({ where: { id: refund.id } });
    await deliverWebhook(
      {
        event: "refund.failed",
        payload: {
          refund: {
            entity: {
              id: providerRefundRef,
              payment_id: `pay_${ctx.item.id}`,
              status: "failed",
              notes: { refundId: refund.id },
            },
          },
        },
      },
      "evt_cancelled_kickoff_refund_failed",
    );
    expect(await reload(ctx.projectRun.id)).toMatchObject({
      status: "IN_PROGRESS",
      startedAt,
      mentorKickoffAt: null,
    });
    expect(
      await db.mentorAssignment.count({
        where: { projectRunId: ctx.projectRun.id, unassignedAt: null },
      }),
    ).toBe(0);
  });

  it("an assignment and a refund request at the same moment cannot both stand", async () => {
    const ctx = await startedRun();
    await ageVacancy(ctx, daysAgo(8));
    const next = await newMentor();
    actAs(ctx.learner);
    // With the full amount that the page showed, as the page sends it. If the new mentor comes first it is only half by
    // then, and nothing is requested.
    const asking = requestRefund({ orderItemId: ctx.item.id, expectedMinor: String(ctx.item.totalMinor) });
    await new Promise((resolve) => setTimeout(resolve, 5));
    actAs(ctx.admin);
    const replacing = replaceMentor({
      projectRunId: ctx.projectRun.id,
      mentorProfileId: next.profile.id,
    });
    const results = await Promise.all([asking, replacing]);
    expect(results.filter((r) => r?.serverError)).toHaveLength(1);
  });
});

describe("the daily job", () => {
  it("reminds staff of vacancies and tells the learner once when the refund opens", async () => {
    const ctx = await startedRun();
    await ageVacancy(ctx, daysAgo(6));
    const notices = (userId: string, title: string) =>
      db.notification.count({ where: { userId, title } });
    const learnerTold = () => notices(ctx.learner.id, "You can ask for a refund");
    const staffTold = () => 
      db.notification.count({ where: { userId: ctx.admin.id, title: { startsWith: "Waiting for our team" } } });

    const first = await runDailyMaintenance();
    expect(first.failedSteps).toEqual([]);
    expect(first.results).toMatchObject({ runsWithoutMentor: 1, refundOptionsOpened: 0 });
    expect([await staffTold(), await learnerTold()]).toEqual([1, 0]);

    await ageVacancy(ctx, daysAgo(7.5));
    await runDailyMaintenance();
    await runDailyMaintenance();
    expect([await staffTold(), await learnerTold()]).toEqual([1, 1]);

    await runDailyMaintenance(daysAhead(1));
    expect([await staffTold(), await learnerTold()]).toEqual([2, 1]);

    // Other words are no news, and a later vacancy is.
    await db.notification.updateMany({
      where: { userId: ctx.learner.id },
      data: { title: "Older words" },
    });
    await runDailyMaintenance();
    expect(await learnerTold()).toBe(0);
    await ageVacancy(ctx, daysAgo(7.2));
    await Promise.all([runDailyMaintenance(), runDailyMaintenance()]);
    expect(await learnerTold()).toBe(1);
  });
});

describe("a run without an order", () => {
  it("is withdrawn by staff after 7 days without a mentor; a bought one is not", async () => {
    const { tenant } = await createTenant();
    const learner = await createUser();
    const admin = await createUser({ role: "admin" });
    const ctx = await createProjectRun({
      organizationId: tenant.id,
      learnerId: learner.id,
      run: { startedAt: daysAgo(12), mentorKickoffAt: daysAgo(10) },
    });
    const withdraw = (projectRunId: string) => {
      actAs(admin);
      return withdrawRun({ projectRunId });
    };
    await ageVacancy(ctx, daysAgo(3));
    expect((await withdraw(ctx.projectRun.id))?.serverError).toContain("after 7 days");
    await ageVacancy(ctx, daysAgo(8));
    expect((await withdraw(ctx.projectRun.id))?.serverError).toBeUndefined();
    expect((await reload(ctx.projectRun.id)).status).toBe("WITHDRAWN");
    expect(await audited("project.withdrawn", ctx.projectRun.id)).toHaveLength(1);

    const bought = await startedRun();
    await ageVacancy(bought, daysAgo(8));
    expect((await withdraw(bought.projectRun.id))?.serverError).toContain("Refund it instead");
  });
});

describe("steps and the final verdict", () => {
  it("an approved step cannot be submitted again", async () => {
    const ctx = await startedRun();
    await submit(ctx);
    await review(ctx, "APPROVED");
    expect((await submit(ctx))?.serverError).toContain("already approved");
    expect(await db.stepSubmission.count()).toBe(1);
    expect((await reload(ctx.projectRun.id)).status).toBe("IN_PROGRESS");
  });

  it("a PASS needs the latest attempt approved and nothing waiting", async () => {
    const ctx = await startedRun();
    const attempt = (attemptNo: number, status: "APPROVED" | "CHANGES_REQUESTED") =>
      db.stepSubmission.create({
        data: {
          projectRunId: ctx.projectRun.id,
          projectVersionId: ctx.version.id,
          projectStepId: ctx.projectStep.id,
          attemptNo,
          status,
        },
      });
    await attempt(1, "APPROVED");
    await attempt(2, "CHANGES_REQUESTED");
    expect((await verdict(ctx, "PASS"))?.serverError).toContain("not approved or handed in");

    expect((await submit(ctx))?.serverError).toBeUndefined();
    expect((await verdict(ctx, "PASS"))?.serverError).toContain("still waiting");
    await review(ctx, "APPROVED");
    expect((await verdict(ctx, "PASS"))?.serverError).toBeUndefined();
    expect((await reload(ctx.projectRun.id)).status).toBe("PASSED");
  });

  it("a FAIL waits for the reviews still open, also after the due date", async () => {
    const ctx = await startedRun({ dueAt: daysAgo(1) });
    await submit(ctx);
    expect((await verdict(ctx, "FAIL"))?.serverError).toContain("still waiting");
    expect((await reload(ctx.projectRun.id)).status).toBe("IN_REVIEW");
    expect(await openReviews(ctx.projectRun.id)).toBe(1);
    expect(await db.ledgerTransaction.count({ where: { kind: "MENTOR_FEE" } })).toBe(0);
  });

  it("nothing is handed in, reviewed or decided before the kickoff time", async () => {
    const ctx = await startedRun();
    await submit(ctx);
    const open = await db.projectReview.findFirstOrThrow({
      where: { projectRunId: ctx.projectRun.id },
    });
    const kickoff = (mentorKickoffAt: Date | null, status?: "IN_PROGRESS") =>
      db.projectRun.update({
        where: { id: ctx.projectRun.id },
        data: { mentorKickoffAt, status },
      });
    const reviewIt = () => {
      actAs(ctx.mentor);
      return reviewStepSubmission({
        projectReviewId: open.id,
        decision: "APPROVED",
        summary: "Read it end to end against the rubric.",
      });
    };
    await kickoff(daysAhead(1));
    expect((await reviewIt())?.serverError).toMatch(/opens at .* IST/);
    expect((await verdict(ctx, "PASS"))?.serverError).toMatch(/opens at .* IST/);
    expect((await verdict(ctx, "FAIL"))?.serverError).toMatch(/opens at .* IST/);
    await kickoff(daysAhead(1), "IN_PROGRESS");
    expect((await submit(ctx))?.serverError).toMatch(/opens at .* IST/);
    await kickoff(null);
    expect((await submit(ctx))?.serverError).toContain("isn't scheduled yet");
    expect(await db.stepSubmission.count()).toBe(1);
    expect(await db.ledgerTransaction.count({ where: { kind: "MENTOR_FEE" } })).toBe(0);

    await kickoff(daysAgo(1));
    expect((await reviewIt())?.serverError).toBeUndefined();
  });

  it("a FAIL waits until every step is done or the due date has passed", async () => {
    const ctx = await startedRun();
    expect((await verdict(ctx, "FAIL"))?.serverError).toContain("not finished yet: M1");
    await submit(ctx);
    await review(ctx, "CHANGES_REQUESTED");
    // The student has not had the chance to fix it.
    expect((await verdict(ctx, "FAIL"))?.serverError).toContain("not finished yet: M1");
    expect((await reload(ctx.projectRun.id)).status).toBe("CHANGES_REQUESTED");
    await db.projectRun.update({
      where: { id: ctx.projectRun.id },
      data: { dueAt: daysAgo(1) },
    });
    expect((await verdict(ctx, "FAIL"))?.serverError).toBeUndefined();
  });

  it("a PASS whose credential could not be issued gets it from the daily job, once", async () => {
    const ctx = await startedRun({ status: "PASSED", completedAt: daysAgo(3) });
    const first = await runDailyMaintenance();
    expect(first.failedSteps).toEqual([]);
    expect(first.results).toMatchObject({
      projectCredentialsIssued: 1,
      projectCredentialsFailing: 0,
    });
    expect((await runDailyMaintenance()).results.projectCredentialsIssued).toBe(0);
    const issued = { projectRunId: ctx.projectRun.id };
    expect(await db.credential.count({ where: issued })).toBe(1);

    // One a person revoked is not brought back.
    await db.credential.updateMany({
      where: issued,
      data: { revokedAt: new Date(), revokeReason: "Plagiarism" },
    });
    await runDailyMaintenance();
    expect(await db.credential.count({ where: issued })).toBe(1);
  });

  it("a missing set of scores is refused, not read as zero", async () => {
    const ctx = await startedRun();
    actAs(ctx.mentor);
    const result = await finalizeProjectRun({
      projectRunId: ctx.projectRun.id,
      decision: "FAIL",
      summary: "Reviewed every milestone against the rubric.",
    } as never);
    expect(result?.validationErrors).toBeTruthy();
    expect((await reload(ctx.projectRun.id)).status).toBe("IN_PROGRESS");
  });

  it.each(["PASS", "FAIL"] as const)(
    "work handed in at the same moment as a %s leaves no review waiting on a finished run",
    async (decision) => {
      const ctx = await startedRun({ dueAt: daysAgo(1) });
      // Read first, so the two actions start together.
      const scores = await scoreAll(ctx.projectRun.id, 70);
      const submitting = submit(ctx);
      await new Promise((resolve) => setTimeout(resolve, 5));
      const deciding = verdict(ctx, decision, scores, []);
      const [submitted, decided] = await Promise.all([submitting, deciding]);
      const run = await reload(ctx.projectRun.id);
      if (decided?.serverError) {
        // Nothing was handed in yet, which only stops a PASS, or it came first and still needs its review.
        expect(submitted?.serverError).toBeUndefined();
        expect(run.status).toBe("IN_REVIEW");
        expect(await openReviews(run.id)).toBe(1);
      } else {
        expect(run.status).toBe(decision === "PASS" ? "PASSED" : "FAILED");
        expect(await openReviews(run.id)).toBe(0);
      }
    },
  );

  it("only http and https links are accepted with a submission", async () => {
    const ctx = await startedRun();
    actAs(ctx.learner);
    const result = await submitStep({
      projectRunId: ctx.projectRun.id,
      projectStepId: ctx.projectStep.id,
      repoUrl: "javascript:alert(1)",
    });
    expect(result?.validationErrors).toBeTruthy();
  });
});
