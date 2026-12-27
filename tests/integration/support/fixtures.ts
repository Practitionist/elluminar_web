import { issueProforma } from "@/lib/commerce/proformas";
import { db } from "@/lib/db";
import { runTerms } from "@/lib/learning/review-rounds";

import type { Prisma } from "@/generated/prisma/client";
import type { MemberRole, OrgStatus, OrgType, PlatformRole } from "@/generated/prisma/enums";

let seq = 0;
/** Unique, slug-safe suffix. Tables are truncated per test; this keeps one test's rows apart. */
const tag = () => `${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Business settings every test starts from. The split rates are arbitrary, illustrative numbers, not
 * commercial terms (those live in Notion, Elluminar / Business Model & Pricing); tests read these
 * constants rather than hard-coding rates.
 */
export const TEST_SETTINGS = {
  gstRateBps: 1800,
  defaultCommissionBps: 1111,
  proCommissionBps: 777,
  pricesIncludeTax: true,
  defaultRefundWindowDays: 14,
  refundConsumptionCapBps: 3000,
  tierReviewSlaHours: 48,
  /**
   * An invented company registered in state 29, so tax is charged and tax invoices are issued. The
   * unregistered supplier is `unregisterSupplier`.
   */
  gstRegistered: true,
  sellerLegalName: "Test Supplier",
  sellerAddress: "1 Test Street, Test City 000000",
  sellerCin: "U00000XX0000XXX000000",
  sellerEmail: "billing@supplier.test",
  sellerPhone: "+91 00000 00000",
  sellerWebsite: "supplier.test",
  sellerGstin: "29AAAAA0000A1Z5",
  sellerStateCode: "29",
  sellerSacCode: "999293",
} as const;

/** What an assignment pays per completed review; the same figures are the seeded rates of every tier. */
export const TEST_FEES = {
  checkpointFeeMinor: 11_100n,
  finalFeeMinor: 22_200n,
  defenseFeeMinor: 33_300n,
} as const;

/** Rewrites the single `platform_settings` row and the three tier rows (setup.ts runs it before each test). */
export async function seedTestSettings() {
  await db.platformSettings.create({
    data: {
      id: 1,
      gstRateBps: TEST_SETTINGS.gstRateBps,
      defaultCommissionBps: TEST_SETTINGS.defaultCommissionBps,
      proCommissionBps: TEST_SETTINGS.proCommissionBps,
      pricesIncludeTax: TEST_SETTINGS.pricesIncludeTax,
      defaultRefundWindowDays: TEST_SETTINGS.defaultRefundWindowDays,
      refundConsumptionCapBps: TEST_SETTINGS.refundConsumptionCapBps,
      gstRegistered: TEST_SETTINGS.gstRegistered,
      sellerLegalName: TEST_SETTINGS.sellerLegalName,
      sellerAddress: TEST_SETTINGS.sellerAddress,
      sellerCin: TEST_SETTINGS.sellerCin,
      sellerEmail: TEST_SETTINGS.sellerEmail,
      sellerPhone: TEST_SETTINGS.sellerPhone,
      sellerWebsite: TEST_SETTINGS.sellerWebsite,
      sellerGstin: TEST_SETTINGS.sellerGstin,
      sellerStateCode: TEST_SETTINGS.sellerStateCode,
      sellerSacCode: TEST_SETTINGS.sellerSacCode,
    },
  });
  await db.projectTierSetting.createMany({
    data: (["SPRINT", "CAPSTONE", "FLAGSHIP"] as const).map((tier) => ({
      tier,
      reviewSlaHours: TEST_SETTINGS.tierReviewSlaHours,
    })),
  });
  await db.mentorFeeRate.createMany({
    data: (["SPRINT", "CAPSTONE", "FLAGSHIP"] as const).flatMap((tier) => [
      { tier, reviewKind: "MENTOR_CHECKPOINT" as const, amountMinor: TEST_FEES.checkpointFeeMinor },
      { tier, reviewKind: "MENTOR_FINAL" as const, amountMinor: TEST_FEES.finalFeeMinor },
      { tier, reviewKind: "DEFENSE" as const, amountMinor: TEST_FEES.defenseFeeMinor },
    ]),
  });
}

/** The platform as it is before GST registration. The stored rate stays, and must be ignored. */
export async function unregisterSupplier() {
  await db.platformSettings.update({
    where: { id: 1 },
    data: { gstRegistered: false, sellerGstin: null, sellerStateCode: null, sellerSacCode: null },
  });
}

/** An invented account to pay into, as staff would enter it. */
export const TEST_BANK = {
  bankAccountName: "Test Supplier",
  bankName: "Test Bank",
  bankAccountNumber: "000000000000",
  bankIfsc: "TEST0000000",
} as const;

/**
 * A contract that staff can start before it is paid: its value is confirmed, everything a proforma needs is on
 * record, and the proforma is issued by the real code.
 */
export async function proformaFor(
  licenseId: string,
  opts: { valueMinor?: bigint; dueAt?: Date } = {},
) {
  const license = await db.orgLicense.update({
    where: { id: licenseId },
    data: { confirmedValueMinor: opts.valueMinor ?? 100_000n },
  });
  await db.organization.update({
    where: { id: license.organizationId },
    data: {
      legalName: "Test Buyer Trust",
      billingAddress: "2 Buyer Road, Test City 000000",
      stateCode: "27",
      billingEmail: "accounts@buyer.test",
    },
  });
  // Long enough ago that proformas can go out.
  await db.platformSettings.update({
    where: { id: 1 },
    data: { ...TEST_BANK, bankChangedAt: new Date(Date.now() - 2 * 86_400_000) },
  });
  return db.$transaction((tx) =>
    issueProforma(tx, {
      licenseId,
      dueAt: opts.dueAt ?? new Date(Date.now() + 10 * 86_400_000),
      replacesId: null,
    }),
  );
}

export type TestUser = { id: string; email: string; name: string; role: PlatformRole };

/** Staff have no power without two-factor, so theirs is set up and passed in the session `actAs` uses. */
export async function passTwoFactor(userId: string) {
  const setup = await db.twoFactor.create({
    data: { userId, secret: "unused", backupCodes: "unused", verified: true },
  });
  await db.verification.create({
    data: {
      identifier: `two-factor-passed:sess_${userId}`,
      value: setup.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
}

export async function createUser(
  opts: { role?: PlatformRole | Lowercase<PlatformRole> } = {},
): Promise<TestUser> {
  const t = tag();
  const role = (opts.role ?? "USER").toUpperCase() as PlatformRole;
  const user = await db.user.create({
    data: { name: `User ${t}`, email: `user-${t}@example.test`, emailVerified: true, role },
  });
  if (role !== "USER") await passTwoFactor(user.id);
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

/** An organization (the tenant) with one ACTIVE owner membership. `tenant` is the Organization row. */
export async function createTenant(
  opts: { type?: OrgType; status?: OrgStatus; ownerRole?: MemberRole } = {},
) {
  const t = tag();
  const owner = await createUser();
  const tenant = await db.organization.create({
    data: {
      slug: `org-${t}`,
      displayName: `Org ${t}`,
      type: opts.type ?? "CREATOR",
      status: opts.status ?? "APPROVED",
    },
  });
  await db.membership.create({
    data: { organizationId: tenant.id, userId: owner.id, role: opts.ownerRole ?? "OWNER" },
  });
  return { tenant, owner };
}

/** A published course with one section, one lesson and an INR price. */
export async function createCourse(
  organizationId: string,
  opts: {
    priceMinor?: bigint;
    status?: "DRAFT" | "PUBLISHED";
    visibility?: "MARKETPLACE" | "TENANT_ONLY" | "PRIVATE";
  } = {},
) {
  const t = tag();
  const course = await db.course.create({
    data: {
      organizationId,
      title: `Course ${t}`,
      slug: `course-${t}`,
      status: opts.status ?? "PUBLISHED",
      visibility: opts.visibility ?? "MARKETPLACE",
    },
  });
  const section = await db.courseSection.create({
    data: { organizationId, courseId: course.id, title: `Section ${t}`, position: 0 },
  });
  const lesson = await db.lesson.create({
    data: {
      organizationId,
      sectionId: section.id,
      courseId: course.id,
      type: "ARTICLE",
      title: `Lesson ${t}`,
      position: 0,
    },
  });
  const price = await db.price.create({
    data: {
      itemType: "COURSE",
      courseId: course.id,
      currency: "INR",
      amountMinor: opts.priceMinor ?? 99_900n,
    },
  });
  return { course, section, lesson, price };
}

type GrantInput = Omit<Prisma.EnrollmentGrantUncheckedCreateInput, "enrollmentId">;

/**
 * Enrols a user with one grant (FREE unless told otherwise), or with none. Written directly, so a
 * test can start from any state; the application's own writer is `src/lib/learning/access-grants.ts`.
 */
export async function enrol(
  user: { id: string },
  courseId: string,
  opts: {
    cohortId?: string;
    progressBps?: number;
    completedAt?: Date;
    grant?: Partial<GrantInput> | null;
  } = {},
) {
  const { organizationId } = await db.course.findUniqueOrThrow({
    where: { id: courseId },
    select: { organizationId: true },
  });
  const { grant = {}, ...data } = opts;
  return db.enrollment.create({
    data: {
      organizationId,
      userId: user.id,
      courseId,
      ...data,
      ...(grant ? { grants: { create: { source: "FREE", ...grant } } } : {}),
    },
    include: { grants: true },
  });
}

/**
 * A published project with one step that a mentor reviews, two included reviews and a marking guide of
 * two criteria (60% and 40%), a run of it, and a
 * mentor assigned at the test fees. Unless it is still waiting for its kickoff, the run was kicked off
 * ten days ago and was due yesterday.
 */
export async function createProjectRun(opts: {
  organizationId: string;
  learnerId: string;
  tier?: "SPRINT" | "CAPSTONE" | "FLAGSHIP";
  defenseRequired?: boolean;
  run?: Partial<Prisma.ProjectInstanceUncheckedCreateInput>;
}) {
  const t = tag();
  const levels = {
    create: [
      { position: 0, label: "Below", scoreBps: 0 },
      { position: 1, label: "Meets", scoreBps: 7000 },
      { position: 2, label: "Exceeds", scoreBps: 9000 },
    ],
  };
  const rubric = await db.rubric.create({
    data: {
      name: `Rubric ${t}`,
      criteria: {
        create: [
          { name: "Works", weightBps: 6000, position: 0, levels },
          { name: "Reads well", weightBps: 4000, position: 1, levels },
        ],
      },
    },
  });
  const project = await db.project.create({
    data: {
      organizationId: opts.organizationId,
      title: `Project ${t}`,
      slug: `project-${t}`,
      tier: opts.tier ?? "SPRINT",
      status: "PUBLISHED",
      summary: "A project",
      brief: "The brief",
      durationWeeksMin: 1,
      durationWeeksMax: 2,
      mentorMinutesBudget: 240,
      rubricId: rubric.id,
      defenseRequired: opts.defenseRequired ?? false,
    },
  });
  const milestone = await db.milestone.create({
    data: {
      organizationId: opts.organizationId,
      projectId: project.id,
      title: "M1",
      description: "",
      position: 0,
      isReviewCheckpoint: true,
    },
  });
  const mentor = await createUser();
  const profile = await db.mentorProfile.create({
    data: { userId: mentor.id, headline: "Mentor", status: "ACTIVE" },
  });
  const status = opts.run?.status ?? "IN_PROGRESS";
  const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000);
  const instance = await db.projectInstance.create({
    data: {
      organizationId: opts.organizationId,
      projectId: project.id,
      userId: opts.learnerId,
      source: "ADMIN_GRANT",
      status,
      ...runTerms(project),
      ...(status === "PENDING_KICKOFF"
        ? {}
        : {
            startedAt: daysFromNow(-12),
            mentorKickoffAt: daysFromNow(-10),
            dueAt: daysFromNow(-1),
          }),
      ...opts.run,
    },
  });
  const assignment = await db.mentorAssignment.create({
    data: { projectInstanceId: instance.id, mentorProfileId: profile.id, ...TEST_FEES },
  });
  return { rubric, project, milestone, mentor, profile, instance, assignment };
}

/** The same score, in percent, for every criterion of the run's own guide: a complete final marking. */
export async function scoreAll(projectInstanceId: string, percent: number) {
  const { rubricId } = await db.projectInstance.findUniqueOrThrow({
    where: { id: projectInstanceId },
    select: { rubricId: true },
  });
  const criteria = await db.rubricCriterion.findMany({
    where: { rubricId },
    orderBy: { position: "asc" },
    select: { id: true },
  });
  return criteria.map((c) => ({ rubricCriterionId: c.id, scoreBps: percent * 100 }));
}

/** The work of a run's only step, handed in for the final marking without a review of its own. */
export function handInForFinal(ctx: {
  instance: { id: string };
  project: { id: string };
  milestone: { id: string };
}) {
  return db.milestoneSubmission.create({
    data: {
      projectInstanceId: ctx.instance.id,
      projectId: ctx.project.id,
      milestoneId: ctx.milestone.id,
      status: "SUBMITTED",
    },
  });
}

/** Replaces the user's active cart with exactly these course ids. */
export async function setCartToCourses(userId: string, courseIds: string[]) {
  await db.cart.updateMany({
    where: { userId, status: "ACTIVE" },
    data: { status: "ABANDONED" },
  });
  return db.cart.create({
    data: {
      userId,
      status: "ACTIVE",
      items: { create: courseIds.map((courseId) => ({ itemType: "COURSE" as const, courseId })) },
    },
  });
}

/** A ledger account (one per owner, kind and currency). Pass no owner for a platform account. */
export async function createLedgerAccount(
  kind:
    | "GATEWAY_CLEARING"
    | "PLATFORM_REVENUE"
    | "TAX_PAYABLE"
    | "REFUNDS_PAYABLE"
    | "EARNINGS_PAYABLE",
  owner: { organizationId?: string } = {},
) {
  return db.ledgerAccount.create({
    data: {
      ownerKind: owner.organizationId ? "ORGANIZATION" : "PLATFORM",
      kind,
      organizationId: owner.organizationId ?? null,
    },
  });
}

/** Account balance of a payable account: credits minus debits. */
export async function payableBalance(accountId: string) {
  const rows = await db.ledgerEntry.groupBy({
    by: ["direction"],
    where: { accountId },
    _sum: { amountMinor: true },
  });
  const sum = (d: "DEBIT" | "CREDIT") =>
    rows.find((r) => r.direction === d)?._sum.amountMinor ?? 0n;
  return sum("CREDIT") - sum("DEBIT");
}

/** Row counts that must stay at exactly one fulfilment's worth. */
export async function fulfilmentFootprint(orderId: string) {
  const [payments, invoices, enrollments, ledgerTransactions, ledgerEntries] = await Promise.all([
    db.payment.count({ where: { orderId } }),
    db.invoice.count({ where: { kind: { not: "CREDIT_NOTE" }, payment: { orderId } } }),
    db.enrollment.count({ where: { grants: { some: { orderItem: { orderId } } } } }),
    db.ledgerTransaction.count({ where: { orderItem: { orderId } } }),
    db.ledgerEntry.count({ where: { transaction: { orderItem: { orderId } } } }),
  ]);
  return { payments, invoices, enrollments, ledgerTransactions, ledgerEntries };
}

/** A paid project order item with its run (before kickoff unless told otherwise) and an assigned mentor. */
export async function boughtProject(
  opts: { run?: Partial<Prisma.ProjectInstanceUncheckedCreateInput> } = {},
) {
  const { tenant } = await createTenant();
  const learner = await createUser();
  const admin = await createUser({ role: "admin" });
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
  // The run needs its order item and the item its project, so the run becomes a purchase last.
  const ctx = await createProjectRun({
    organizationId: tenant.id,
    learnerId: learner.id,
    run: { status: "PENDING_KICKOFF", ...opts.run },
  });
  const item = await db.orderItem.create({
    data: {
      orderId: order.id,
      itemType: "PROJECT",
      projectId: ctx.project.id,
      sellerOrganizationId: tenant.id,
      titleSnapshot: ctx.project.title,
      unitAmountMinor: 118_000n,
      taxMinor: 18_000n,
      taxRateBps: 1800,
      totalMinor: 118_000n,
      commissionBpsSnapshot: 1111, // illustrative
      platformFeeMinor: 11_110n,
      sellerEarningsMinor: 88_890n,
      fulfillmentStatus: "FULFILLED",
    },
  });
  await db.projectInstance.update({
    where: { id: ctx.instance.id },
    data: { source: "PURCHASE", orderItemId: item.id },
  });
  await db.payment.create({
    data: {
      orderId: order.id,
      provider: "RAZORPAY",
      mode: "TEST",
      providerOrderRef: `order_${item.id}`,
      providerPaymentRef: `pay_${item.id}`,
      amountMinor: 118_000n,
      currency: "INR",
      status: "CAPTURED",
      capturedAt: new Date(),
    },
  });
  return { ...ctx, tenant, learner, admin, item };
}
