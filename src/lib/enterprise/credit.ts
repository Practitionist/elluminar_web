import "server-only";

import { db } from "@/lib/db";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, poolRedemptionRecipe } from "@/lib/commerce/ledger-recipes";
import { getPlatformSettings } from "@/lib/commerce/pricing";
import { canAfford, computeConsumptionEconomics } from "@/lib/enterprise/credit-math";
import { Prisma } from "@/generated/prisma/client";

export class RedemptionError extends Error {}

/**
 * Credit-pool redemption — the flagged concurrency hot spot. One transaction:
 * FOR UPDATE lock on the license row → Σ consumption → balance check at the
 * current catalog price → consumption insert (uniques absorb double-submit)
 * → enrollment/instance → ledger postings identical to a retail sale.
 */
export async function redeemFromCreditPool(input: {
  licenseId: string;
  userId: string;
  itemType: "COURSE" | "PROJECT";
  courseId?: string;
  projectId?: string;
}) {
  const { gstRateBps, defaultCommissionBps } = await getPlatformSettings();

  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "org_licenses" WHERE "id" = ${input.licenseId}::uuid FOR UPDATE`;

    const license = await tx.orgLicense.findUniqueOrThrow({
      where: { id: input.licenseId },
    });
    const now = new Date();
    if (
      license.kind !== "CREDIT_POOL" ||
      license.status !== "ACTIVE" ||
      license.startsAt > now ||
      license.endsAt < now
    ) {
      throw new RedemptionError("This credit pool isn't active.");
    }
    // Redeemer must be an active member of the org.
    const membership = await tx.membership.findFirst({
      where: { organizationId: license.organizationId, userId: input.userId, status: "ACTIVE" },
      select: { id: true },
    });
    if (!membership) throw new RedemptionError("You're not a member of this organization.");

    // Current catalog price + seller economics inputs.
    let grossMinor: bigint;
    let sellerOrganizationId: string;
    let commissionBps: number;
    let title: string;
    if (input.itemType === "COURSE") {
      if (!input.courseId) throw new RedemptionError("Missing course.");
      // Published AND on the marketplace — the listing `/learn/org` offers. The
      // id is caller-supplied, so status alone would let a pool buy its way
      // into a private or storefront-only course.
      const course = await tx.course.findFirst({
        where: { id: input.courseId, status: "PUBLISHED", visibility: "MARKETPLACE" },
        include: { organization: true },
      });
      if (!course) throw new RedemptionError("Course unavailable.");
      const price = await tx.price.findFirst({
        where: { courseId: course.id, currency: "INR", region: null, active: true },
      });
      if (!price) throw new RedemptionError("Course has no price.");
      grossMinor = price.amountMinor;
      sellerOrganizationId = course.organizationId;
      commissionBps = course.organization.commissionBps ?? defaultCommissionBps;
      title = course.title;
    } else {
      if (!input.projectId) throw new RedemptionError("Missing project.");
      const project = await tx.project.findFirst({
        where: { id: input.projectId, status: "PUBLISHED", visibility: "MARKETPLACE" },
        include: { organization: true },
      });
      if (!project) throw new RedemptionError("Project unavailable.");
      const price = await tx.price.findFirst({
        where: {
          projectId: project.id,
          currency: "INR",
          region: null,
          active: true,
          mentorLevel: null,
        },
      });
      if (!price) throw new RedemptionError("Project has no price.");
      grossMinor = price.amountMinor;
      sellerOrganizationId = project.organizationId;
      commissionBps = project.organization.commissionBps ?? defaultCommissionBps;
      title = project.title;
    }

    const consumptions = await tx.licenseConsumption.aggregate({
      where: { licenseId: license.id },
      _sum: { amountMinor: true },
    });
    const consumed = consumptions._sum.amountMinor ?? 0n;
    if (!canAfford(license.contractValueMinor ?? 0n, consumed, grossMinor)) {
      throw new RedemptionError(
        "Insufficient pool balance for this item — contact your admin.",
      );
    }

    // Per-user double-redeem guard is also enforced by the unique constraints.
    const consumption = await tx.licenseConsumption
      .create({
        data: {
          organizationId: license.organizationId,
          licenseId: license.id,
          userId: input.userId,
          itemType: input.itemType,
          courseId: input.itemType === "COURSE" ? input.courseId : null,
          projectId: input.itemType === "PROJECT" ? input.projectId : null,
          amountMinor: grossMinor,
        },
      })
      .catch((err) => {
        // Only a unique-constraint hit means "already redeemed" — FK errors,
        // serialization failures etc. must surface as what they are.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
          throw new RedemptionError("You've already redeemed this item from the pool.");
        }
        throw err;
      });

    // Fulfillment
    let enrollmentId: string | null = null;
    let projectInstanceId: string | null = null;
    if (input.itemType === "COURSE") {
      const existing = await tx.enrollment.findFirst({
        where: { userId: input.userId, courseId: input.courseId!, cohortId: null },
      });
      const lastsThroughLicense =
        existing &&
        (existing.status === "ACTIVE" || existing.status === "COMPLETED") &&
        (existing.expiresAt === null || existing.expiresAt >= license.endsAt);
      if (existing && lastsThroughLicense) {
        // Already enrolled for at least the licence window (e.g. a personal
        // purchase) — keep it; a second redemption is stopped by the unique above.
        enrollmentId = existing.id;
      } else if (existing) {
        // The one self-paced row ((user, course, cohort) is unique with NULLS NOT
        // DISTINCT) is expired, revoked, or ends before the licence does: the
        // pool pays for it, so it becomes this licence's grant. Compare-and-swap
        // on what we read; progress and completion stay.
        const granted = await tx.enrollment.updateMany({
          where: { id: existing.id, status: existing.status, expiresAt: existing.expiresAt },
          data: {
            status: existing.completedAt ? "COMPLETED" : "ACTIVE",
            source: "ORG_LICENSE",
            orgLicenseId: license.id,
            expiresAt: license.endsAt,
            subscriptionId: null,
            orderItemId: null,
            activatedAt: now,
          },
        });
        if (granted.count !== 1) {
          throw new RedemptionError("Your enrollment changed while redeeming — please try again.");
        }
        enrollmentId = existing.id;
      } else {
        const enrollment = await tx.enrollment.create({
          data: {
            organizationId: sellerOrganizationId,
            userId: input.userId,
            courseId: input.courseId!,
            source: "ORG_LICENSE",
            orgLicenseId: license.id,
            expiresAt: license.endsAt,
          },
        });
        enrollmentId = enrollment.id;
      }
    } else {
      const instance = await tx.projectInstance.create({
        data: {
          organizationId: sellerOrganizationId,
          projectId: input.projectId!,
          userId: input.userId,
          source: "ORG_LICENSE",
          requestedMentorLevel: null,
        },
      });
      projectInstanceId = instance.id;
    }
    await tx.licenseConsumption.update({
      where: { id: consumption.id },
      data: { enrollmentId, projectInstanceId },
    });

    // The seller earns what a retail sale of the same item pays; the pool's cash and GST were
    // posted when the licence was paid, so the share moves out of platform revenue.
    const economics = computeConsumptionEconomics({ grossMinor, gstRateBps, commissionBps });
    await postLedgerTransaction(tx, {
      kind: "SALE",
      idempotencyKey: ledgerKeys.poolRedemption(consumption.id),
      currency: license.currency,
      lines: poolRedemptionRecipe({
        sellerOrganizationId,
        sellerEarningsMinor: economics.sellerEarningsMinor,
      }),
      projectInstanceId: projectInstanceId ?? undefined,
      memo: `Credit-pool redemption: ${title}`,
    });

    return { consumptionId: consumption.id, enrollmentId, projectInstanceId, title };
  });
}
