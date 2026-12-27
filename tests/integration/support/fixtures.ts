import { issueProforma } from "@/lib/commerce/proformas";
import { db } from "@/lib/db";

import type { Prisma } from "@/generated/prisma/client";
import type {
  OrganizationRole,
  OrgSideStatus,
  OrgStatus,
  OrgType,
  PlatformRole,
} from "@/generated/prisma/enums";
import { newProduct } from "@/lib/new-product";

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

/** Rewrites the single `platform_settings` row and the mentor fees (setup.ts runs it before each test). */
export async function seedTestSettings() {
  await db.platformSettings.create({
    data: {
      id: 1,
      gstRateBps: TEST_SETTINGS.gstRateBps,
      defaultCommissionBps: TEST_SETTINGS.defaultCommissionBps,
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
  const license = await db.license.update({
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

/**
 * An organization (the tenant) with one ACTIVE owner membership. `tenant` is the Organization row. Without
 * `sides` the database gives it the one that goes with its type and status.
 */
export async function createTenant(
  opts: {
    type?: OrgType;
    status?: OrgStatus;
    sides?: { sellStatus?: OrgSideStatus; buyStatus?: OrgSideStatus };
    ownerRole?: OrganizationRole;
  } = {},
) {
  const t = tag();
  const owner = await createUser();
  const tenant = await db.organization.create({
    data: {
      slug: `org-${t}`,
      displayName: `Org ${t}`,
      type: opts.type ?? "STUDIO",
      status: opts.status ?? "APPROVED",
      ...opts.sides,
    },
  });
  await db.membership.create({
    data: { organizationId: tenant.id, userId: owner.id, role: opts.ownerRole ?? "ORG_OWNER" },
  });
  return { tenant, owner };
}

/**
 * The platform's own organization, made on first use: there is only one. A contract with a college names only its items,
 * or the college's own (`src/lib/enterprise/contract-items.ts`).
 */
export async function platformShop() {
  const existing = await db.organization.findFirst({ where: { isPlatform: true } });
  if (existing) return existing;
  const { tenant } = await createTenant();
  return makePlatform(tenant.id);
}

/** Turns the organization that sells something already into the platform's own. */
export const makePlatform = (organizationId: string) =>
  db.organization.update({ where: { id: organizationId }, data: { isPlatform: true } });

/** A published course with one section, one lesson and an INR price. */
export async function createCourse(
  organizationId: string,
  opts: {
    priceMinor?: bigint;
    status?: "DRAFT" | "PUBLISHED";
    visibility?: "MARKETPLACE" | "STUDIO_PAGE_ONLY" | "PRIVATE";
  } = {},
) {
  const t = tag();
  const { course: own, ...product } = await db.product.create({
    data: newProduct({
      type: "COURSE",
      organizationId,
      title: `Course ${t}`,
      slug: `course-${t}`,
      status: opts.status ?? "PUBLISHED",
      visibility: opts.visibility ?? "MARKETPLACE",
      course: { create: {} },
    }),
    include: { course: true },
  });
  // Both rows in one, as a test thinks of it: the name and the status are the product's.
  const course = { ...product, ...own! };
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
      productType: "COURSE",
      productId: course.id,
      currency: "INR",
      amountMinor: opts.priceMinor ?? 99_900n,
    },
  });
  return { course, section, lesson, price };
}

/** A plan on sale, with its product's code and name beside its own fields. */
export async function createPlan(
  code: string,
  name: string,
  features: Prisma.SubscriptionPlanCreateWithoutProductInput = {},
) {
  const { plan } = await db.product.create({
    data: newProduct({ type: "PLAN", slug: code, title: name, status: "PUBLISHED", plan: { create: features } }),
    include: { plan: true },
  });
  return { ...plan!, code, name };
}

/** A cohort of a course that is open, with a price for a seat unless it is null. */
export async function createCohort(
  course: { id: string; organizationId: string },
  opts: { priceMinor?: bigint | null; capacity?: number } = {},
) {
  const { priceMinor = 250_000n, capacity } = opts;
  const t = tag();
  return db.cohort.create({
    data: {
      organizationId: course.organizationId,
      courseId: course.id,
      name: `Cohort ${t}`,
      slug: `cohort-${t}`,
      startsAt: new Date(Date.now() + 30 * 86_400_000),
      status: "OPEN",
      capacity,
      ...(priceMinor === null
        ? {}
        : { prices: { create: { productType: "COURSE", amountMinor: priceMinor } } }),
    },
  });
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
      sellerOrganizationId: organizationId,
      userId: user.id,
      courseId,
      ...data,
      ...(grant ? { grants: { create: { source: "FREE", ...grant } } } : {}),
    },
    include: { grants: true },
  });
}

/** A project that is not on sale and has no version yet. */
export async function createDraftProject(
  organizationId: string,
  opts: { tier?: "SPRINT" | "CAPSTONE" | "FLAGSHIP"; defenseRequired?: boolean } = {},
) {
  const t = tag();
  const { id } = await db.product.create({
    data: newProduct({
      type: "PROJECT",
      organizationId,
      title: `Project ${t}`,
      slug: `project-${t}`,
      summary: "A project",
      project: {
        create: {
          tier: opts.tier ?? "SPRINT",
          durationWeeksMin: 1,
          durationWeeksMax: 2,
          mentorMinutesBudget: 240,
          defenseRequired: opts.defenseRequired ?? false,
        },
      },
    }),
  });
  return { id, organizationId };
}

type StepInput = { title: string; isReviewCheckpoint: boolean };

/** The next version of a project, with these steps. Approved and on sale, unless it is only a draft. */
export async function createVersion(
  project: { id: string; organizationId: string },
  content: { rubricId: string; brief?: string; includedReviews?: number; steps: StepInput[] },
  { approve = true } = {},
) {
  const { organizationId, id: projectId } = project;
  const { steps, brief = "The brief", ...rest } = content;
  const number = (await db.projectVersion.count({ where: { projectId } })) + 1;
  const { id } = await db.projectVersion.create({
    data: { organizationId, projectId, number, brief, ...rest },
  });
  // One at a time and before the approval: an approved version is final.
  for (const [position, step] of steps.entries()) {
    await db.projectStep.create({
      data: { organizationId, projectVersionId: id, description: "", position, ...step },
    });
  }
  if (approve) {
    const now = new Date();
    await db.projectVersion.update({ where: { id }, data: { submittedAt: now, approvedAt: now } });
    await db.product.update({
      where: { id: projectId },
      data: { status: "PUBLISHED", publishedVersionId: id },
    });
  }
  return db.projectVersion.findUniqueOrThrow({
    where: { id },
    include: { steps: { orderBy: { position: "asc" } } },
  });
}

/** Turns the triggers off for one statement, to put an approved version in a state the application never writes. */
export async function withoutGuards(write: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    await write(tx);
  });
}

/**
 * A published project with one step that a mentor reviews, two included reviews and a marking guide of
 * two criteria (60% and 40%), a run of it, and a
 * mentor assigned at the test fees. Unless it is still waiting for its kickoff, the run was kicked off
 * ten days ago and was due yesterday. A finished one has a date and a result.
 */
export async function createProjectRun(opts: {
  organizationId: string;
  learnerId: string;
  tier?: "SPRINT" | "CAPSTONE" | "FLAGSHIP";
  defenseRequired?: boolean;
  /** Steps besides the first one, "M1". */
  version?: { includedReviews?: number; moreSteps?: StepInput[] };
  run?: Partial<Prisma.ProjectRunUncheckedCreateInput>;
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
  const { id: projectId } = await createDraftProject(opts.organizationId, {
    tier: opts.tier,
    defenseRequired: opts.defenseRequired,
  });
  const version = await createVersion(
    { id: projectId, organizationId: opts.organizationId },
    {
      rubricId: rubric.id,
      includedReviews: opts.version?.includedReviews,
      steps: [{ title: "M1", isReviewCheckpoint: true }, ...(opts.version?.moreSteps ?? [])],
    },
  );
  const { product, ...own } = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    include: { product: true },
  });
  const project = { ...product, ...own };
  const projectStep = version.steps[0]!;
  const mentor = await createUser();
  const profile = await db.mentorProfile.create({
    data: { userId: mentor.id, headline: "Mentor", status: "ACTIVE" },
  });
  const status = opts.run?.status ?? "IN_PROGRESS";
  const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000);
  const projectRun = await db.projectRun.create({
    data: {
      sellerOrganizationId: opts.organizationId,
      projectId: project.id,
      userId: opts.learnerId,
      source: "ADMIN_GRANT",
      status,
      projectVersionId: version.id,
      ...(status === "PENDING_KICKOFF"
        ? {}
        : {
            startedAt: daysFromNow(-12),
            mentorKickoffAt: daysFromNow(-10),
            dueAt: daysFromNow(-1),
          }),
      ...(status === "PASSED" || status === "FAILED"
        ? { completedAt: new Date(), finalScoreBps: status === "PASSED" ? 8000 : 4000 }
        : {}),
      ...opts.run,
    },
  });
  const assignment = await db.mentorAssignment.create({
    data: { projectRunId: projectRun.id, mentorProfileId: profile.id, ...TEST_FEES },
  });
  return { rubric, project, version, projectStep, mentor, profile, projectRun, assignment };
}

/** The same score, in percent, for every criterion of the run's own guide: a complete final marking. */
export async function scoreAll(projectRunId: string, percent: number) {
  const {
    projectVersion: { rubricId },
  } = await db.projectRun.findUniqueOrThrow({
    where: { id: projectRunId },
    select: { projectVersion: { select: { rubricId: true } } },
  });
  const criteria = await db.rubricCriterion.findMany({
    where: { rubricId },
    orderBy: { position: "asc" },
    select: { id: true },
  });
  return criteria.map((c) => ({ rubricCriterionId: c.id, scoreBps: percent * 100 }));
}

/** The latest hand-in of every step: what a mentor has on the page when giving the final marking. */
export async function workShown(projectRunId: string) {
  const latest = await db.stepSubmission.findMany({
    where: { projectRunId },
    orderBy: { attemptNo: "desc" },
    distinct: ["projectStepId"],
    select: { id: true },
  });
  return latest.map((s) => s.id);
}

/** The work of a run's only step, handed in for the final marking without a review of its own. */
export function handInForFinal(ctx: {
  projectRun: { id: string };
  version: { id: string };
  projectStep: { id: string };
}) {
  return db.stepSubmission.create({
    data: {
      projectRunId: ctx.projectRun.id,
      projectVersionId: ctx.version.id,
      projectStepId: ctx.projectStep.id,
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
      items: { create: courseIds.map((productId) => ({ productType: "COURSE" as const, productId })) },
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
  opts: Pick<Parameters<typeof createProjectRun>[0], "run" | "version" | "tier" | "defenseRequired"> & {
    item?: Partial<Prisma.OrderItemUncheckedCreateInput>;
  } = {},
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
    tier: opts.tier,
    defenseRequired: opts.defenseRequired,
    version: opts.version,
    run: { status: "PENDING_KICKOFF", ...opts.run },
  });
  const item = await db.orderItem.create({
    data: {
      orderId: order.id,
      productType: "PROJECT",
      productId: ctx.project.id,
      projectVersionId: ctx.version.id,
      sellerOrganizationId: tenant.id,
      title: ctx.project.title,
      unitAmountMinor: 118_000n,
      taxMinor: 18_000n,
      taxRateBps: 1800,
      totalMinor: 118_000n,
      commissionBps: 1111, // illustrative
      platformFeeMinor: 11_110n,
      sellerEarningsMinor: 88_890n,
      refundRuleVersion: 1,
      fulfillmentStatus: "FULFILLED",
      ...opts.item,
    },
  });
  await db.projectRun.update({
    where: { id: ctx.projectRun.id },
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
