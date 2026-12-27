// Shared building blocks for the seed. Everything here is idempotent: rows are found by a natural key
// (slug, email, idempotency key) before they are created, so re-running never duplicates.

import type {
  BillingInterval,
  LedgerAccountKind,
  LedgerOwnerKind,
  MentorLevel,
  OrganizationRole,
  OrgStatus,
  OrgType,
  PlatformRole,
  Prisma,
  PrismaClient,
  ProductType,
} from "../../src/generated/prisma/client";
import { newProduct, type NewProduct } from "../../src/lib/new-product";

/** Either the client or an interactive-transaction client. */
export type Db = PrismaClient | Prisma.TransactionClient;

export const INR = "INR";
export const SEED_EMAIL_DOMAIN = "seed.elluminar.invalid";

export const paise = (rupees: number) => BigInt(Math.round(rupees * 100));
export const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
export const daysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000);

export async function ensureUser(
  db: PrismaClient,
  email: string,
  name: string,
  role: PlatformRole = "USER",
) {
  const now = new Date();
  // Demo and staff accounts count as confirmed adults, so they can sign in past the age gate.
  await db.user.updateMany({
    where: { email, adultConfirmedAt: null },
    data: { adultConfirmedAt: now },
  });
  return db.user.upsert({
    where: { email },
    update: { role },
    create: { email, name, role, emailVerified: true, onboardedAt: now, adultConfirmedAt: now },
  });
}

export async function ensureOrg(
  db: PrismaClient,
  opts: {
    slug: string;
    displayName: string;
    type: OrgType;
    status: OrgStatus;
    about?: string;
    commissionBps?: number | null;
    isPlatform?: boolean;
  },
) {
  const approved = opts.status === "APPROVED" ? { approvedAt: new Date() } : {};
  return db.organization.upsert({
    where: { slug: opts.slug },
    update: { type: opts.type, status: opts.status, isPlatform: opts.isPlatform },
    create: {
      slug: opts.slug,
      displayName: opts.displayName,
      type: opts.type,
      status: opts.status,
      about: opts.about ?? null,
      commissionBps: opts.commissionBps ?? null,
      isPlatform: opts.isPlatform ?? false,
      ...approved,
    },
  });
}

export async function ensureMember(
  db: PrismaClient,
  organizationId: string,
  userId: string,
  role: OrganizationRole,
) {
  return db.membership.upsert({
    where: { organizationId_userId: { organizationId, userId } },
    update: { role, status: "ACTIVE" },
    create: { organizationId, userId, role },
  });
}

/** A course or a project of a studio, found by its address or made with its own row in one go. One that exists stays as it is. */
export async function ensureProduct(
  db: PrismaClient,
  data: NewProduct & { type: "COURSE" | "PROJECT"; organizationId: string },
) {
  const { type, organizationId, slug } = data;
  const product =
    (await db.product.findFirst({ where: { type, organizationId, slug } })) ??
    (await db.product.create({ data: newProduct(data) }));
  return { ...product, organizationId };
}

/**
 * The list price of a product, or of one cohort, mentor level or billing interval of it. One that exists keeps its
 * amount. The three are always named: the price of a cohort is not the price of its course.
 */
export async function ensurePrice(
  db: Db,
  product: { id: string; type: ProductType },
  amountMinor: bigint,
  variant: { cohortId?: string; mentorLevel?: MentorLevel; interval?: BillingInterval } = {},
) {
  const where = {
    productId: product.id,
    cohortId: variant.cohortId ?? null,
    mentorLevel: variant.mentorLevel ?? null,
    interval: variant.interval ?? null,
    currency: INR,
    region: null,
  };
  return (
    (await db.price.findFirst({ where })) ??
    db.price.create({ data: { ...where, productType: product.type, amountMinor } })
  );
}

/**
 * An enrollment with one open grant from `grant`, as `src/lib/learning/access-grants.ts` writes them.
 * An existing enrollment keeps its progress and only gains the grant it lacks.
 */
export async function ensureEnrollment(
  db: Db,
  input: {
    organizationId: string;
    userId: string;
    courseId: string;
    progress?: { progressBps: number; completedAt?: Date | null; lastActivityAt?: Date };
    grant: Omit<Prisma.EnrollmentGrantUncheckedCreateInput, "enrollmentId">;
  },
) {
  const { organizationId, userId, courseId, grant } = input;
  const enrollment =
    (await db.enrollment.findFirst({ where: { userId, courseId, cohortId: null } })) ??
    (await db.enrollment.create({ data: { sellerOrganizationId: organizationId, userId, courseId, ...input.progress } }));
  const { source, orderItemId, licenseId, programEnrollmentId } = grant;
  const open = await db.enrollmentGrant.findFirst({
    where: {
      enrollmentId: enrollment.id,
      revokedAt: null,
      source,
      orderItemId: orderItemId ?? null,
      licenseId: licenseId ?? null,
      programEnrollmentId: programEnrollmentId ?? null,
    },
  });
  if (!open) await db.enrollmentGrant.create({ data: { ...grant, enrollmentId: enrollment.id } });
  return enrollment;
}

type Owner = { organizationId?: string; mentorProfileId?: string };

/** One ledger account per (owner, kind, currency); created on first use. */
export async function ensureLedgerAccount(db: Db, kind: LedgerAccountKind, owner: Owner = {}) {
  const ownerKind: LedgerOwnerKind = owner.organizationId
    ? "ORGANIZATION"
    : owner.mentorProfileId
      ? "MENTOR"
      : "PLATFORM";
  const where = {
    ownerKind,
    kind,
    currency: INR,
    organizationId: owner.organizationId ?? null,
    mentorProfileId: owner.mentorProfileId ?? null,
  };
  const existing = await db.ledgerAccount.findFirst({ where });
  if (existing) return existing;
  return db.ledgerAccount.create({ data: where });
}

/**
 * The first version of a project, approved and on sale, unless it has one. The steps go in before the approval,
 * because an approved version is final. The project itself has to be created as DRAFT: PUBLISHED needs a version.
 */
export async function ensurePublishedVersion(
  db: PrismaClient,
  project: { id: string; organizationId: string; publishedVersionId: string | null },
  content: Pick<Prisma.ProjectVersionUncheckedCreateInput, "brief" | "rubricId" | "includedReviews"> & {
    steps: Array<Omit<Prisma.ProjectStepCreateManyInput, "organizationId" | "projectVersionId">>;
  },
) {
  if (project.publishedVersionId) {
    return db.projectVersion.findUniqueOrThrow({ where: { id: project.publishedVersionId } });
  }
  const { steps, ...version } = content;
  const { organizationId, id: projectId } = project;
  return db.$transaction(async (tx) => {
    const { id } = await tx.projectVersion.create({
      data: { organizationId, projectId, number: 1, ...version },
    });
    await tx.projectStep.createMany({
      data: steps.map((step) => ({ ...step, organizationId, projectVersionId: id })),
    });
    const now = new Date();
    const approved = await tx.projectVersion.update({
      where: { id },
      data: { submittedAt: now, approvedAt: now },
    });
    await tx.product.update({
      where: { id: projectId },
      data: { status: "PUBLISHED", publishedVersionId: id, publishedAt: now },
    });
    return approved;
  });
}

/**
 * Tax-inclusive split of one order line: tax out of the gross, then the platform fee out of the base.
 * Integer paise only; the three parts always add back to the gross.
 */
export function splitSale(grossMinor: bigint, taxRateBps: number, commissionBps: number) {
  const base = (grossMinor * 10_000n) / (10_000n + BigInt(taxRateBps));
  const tax = grossMinor - base;
  const platformFee = (base * BigInt(commissionBps)) / 10_000n;
  const sellerEarnings = base - platformFee;
  return { base, tax, platformFee, sellerEarnings };
}

type Posting = { accountId: string; direction: "DEBIT" | "CREDIT"; amountMinor: bigint };

/** Posts one balanced ledger transaction; a repeat of the same idempotency key is a no-op. */
export async function postLedger(
  db: Db,
  txn: {
    kind: "SALE" | "REFUND" | "MENTOR_FEE" | "PAYOUT";
    idempotencyKey: string;
    paymentId?: string;
    orderItemId?: string;
    refundId?: string;
    payoutId?: string;
    projectRunId?: string;
    projectReviewId?: string;
    memo?: string;
    /** Left out: now. A sale old enough to be paid out is posted in the past. */
    postedAt?: Date;
  },
  entries: Posting[],
) {
  const existing = await db.ledgerTransaction.findUnique({
    where: { idempotencyKey: txn.idempotencyKey },
  });
  if (existing) return existing;

  const live = entries.filter((e) => e.amountMinor > 0n);
  const debit = live.filter((e) => e.direction === "DEBIT").reduce((s, e) => s + e.amountMinor, 0n);
  const credit = live
    .filter((e) => e.direction === "CREDIT")
    .reduce((s, e) => s + e.amountMinor, 0n);
  if (debit !== credit) throw new Error(`Seed ledger ${txn.idempotencyKey} is unbalanced`);

  return db.ledgerTransaction.create({
    data: { ...txn, currency: INR, entries: { create: live } },
  });
}
