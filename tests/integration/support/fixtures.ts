import { db } from "@/lib/db";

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
  defaultMentorPayoutBps: 3333,
  pricesIncludeTax: true,
  defaultRefundWindowDays: 14,
  refundConsumptionCapBps: 3000,
  tierMentorAttributableBps: 4444,
  tierReviewSlaHours: 48,
} as const;

/** Rewrites the single `platform_settings` row and the three tier rows (setup.ts runs it before each test). */
export async function seedTestSettings() {
  await db.platformSettings.create({
    data: {
      id: 1,
      gstRateBps: TEST_SETTINGS.gstRateBps,
      defaultCommissionBps: TEST_SETTINGS.defaultCommissionBps,
      proCommissionBps: TEST_SETTINGS.proCommissionBps,
      defaultMentorPayoutBps: TEST_SETTINGS.defaultMentorPayoutBps,
      pricesIncludeTax: TEST_SETTINGS.pricesIncludeTax,
      defaultRefundWindowDays: TEST_SETTINGS.defaultRefundWindowDays,
      refundConsumptionCapBps: TEST_SETTINGS.refundConsumptionCapBps,
    },
  });
  await db.projectTierSetting.createMany({
    data: (["SPRINT", "CAPSTONE", "FLAGSHIP"] as const).map((tier) => ({
      tier,
      mentorAttributableBps: TEST_SETTINGS.tierMentorAttributableBps,
      reviewSlaHours: TEST_SETTINGS.tierReviewSlaHours,
    })),
  });
}

export type TestUser = { id: string; email: string; name: string; role: PlatformRole };

export async function createUser(
  opts: { role?: PlatformRole | Lowercase<PlatformRole> } = {},
): Promise<TestUser> {
  const t = tag();
  const role = (opts.role ?? "USER").toUpperCase() as PlatformRole;
  const user = await db.user.create({
    data: { name: `User ${t}`, email: `user-${t}@example.test`, emailVerified: true, role },
  });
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
    db.invoice.count({ where: { kind: "TAX_INVOICE", payment: { orderId } } }),
    db.enrollment.count({ where: { orderItem: { orderId } } }),
    db.ledgerTransaction.count({ where: { orderItem: { orderId } } }),
    db.ledgerEntry.count({ where: { transaction: { orderItem: { orderId } } } }),
  ]);
  return { payments, invoices, enrollments, ledgerTransactions, ledgerEntries };
}
