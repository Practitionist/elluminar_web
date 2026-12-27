import "server-only";

import { LISTED_WHERE } from "@/lib/catalog-visibility";
import { db } from "@/lib/db";
import { sellerCommissionBps } from "@/lib/commerce/commission";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, poolRedemptionRecipe } from "@/lib/commerce/ledger-recipes";
import { getPlatformSettings } from "@/lib/commerce/pricing";
import {
  isProjectComingSoon,
  PROJECT_COMING_SOON_MESSAGE,
} from "@/lib/commerce/project-availability";
import { projectNetBlocker } from "@/lib/commerce/project-price-floor";
import { canAfford, computeRedemptionEconomics, poolFundsMinor } from "@/lib/enterprise/credit-math";
import { settledOnLicenseMinor } from "@/lib/enterprise/license-funding";
import { grantCourseAccess } from "@/lib/learning/access-grants";
import { taxFromInclusive } from "@/lib/money";
import { Prisma } from "@/generated/prisma/client";

export class RedemptionError extends Error {}

/**
 * Credit-pool redemption — the flagged concurrency hot spot. One transaction:
 * FOR UPDATE lock on the license row → Σ redemption against the money received for
 * the pool (plus any allowance staff set) → balance check at the current catalog price → redemption insert (uniques absorb double-submit)
 * → enrollment/run → ledger postings identical to a retail sale.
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
    await tx.$queryRaw`SELECT "id" FROM "licenses" WHERE "id" = ${input.licenseId}::uuid FOR UPDATE`;

    const license = await tx.license.findUniqueOrThrow({
      where: { id: input.licenseId },
    });
    const now = new Date();
    if (
      license.kind !== "CREDIT_POOL" ||
      license.status !== "ACTIVE" ||
      license.startsAt > now ||
      license.endsAt <= now
    ) {
      throw new RedemptionError("This credit pool isn't active.");
    }
    // Redeemer must be an active member of the org.
    const membership = await tx.membership.findFirst({
      where: { organizationId: license.organizationId, userId: input.userId, status: "ACTIVE" },
      select: { id: true },
    });
    if (!membership) throw new RedemptionError("You're not a member of this organisation.");

    // Current catalog price + seller economics inputs.
    let grossMinor: bigint;
    let sellerOrganizationId: string;
    let commissionBps: number;
    let title: string;
    let projectVersionId: string | null = null;
    if (input.itemType === "COURSE") {
      if (!input.courseId) throw new RedemptionError("Missing course.");
      // Exactly the listing `/learn/org` offers. The id is caller-supplied, so status alone would let a
      // pool buy its way into a private or storefront-only course, or one of a seller who isn't approved.
      const course = await tx.course.findFirst({
        where: { id: input.courseId, ...LISTED_WHERE },
        include: { organization: true },
      });
      if (!course) throw new RedemptionError("Course unavailable.");
      const price = await tx.price.findFirst({
        where: { courseId: course.id, currency: "INR", region: null, active: true },
      });
      if (!price) throw new RedemptionError("Course has no price.");
      grossMinor = price.amountMinor;
      sellerOrganizationId = course.organizationId;
      commissionBps = sellerCommissionBps(course.organization) ?? defaultCommissionBps;
      title = course.title;
    } else {
      if (!input.projectId) throw new RedemptionError("Missing project.");
      const project = await tx.project.findFirst({
        where: { id: input.projectId, ...LISTED_WHERE },
        include: { organization: true, publishedVersion: true },
      });
      if (!project?.publishedVersion) throw new RedemptionError("Project unavailable.");
      if (isProjectComingSoon(project)) throw new RedemptionError(PROJECT_COMING_SOON_MESSAGE);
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
      const { taxableMinor } = taxFromInclusive(price.amountMinor, gstRateBps);
      if (await projectNetBlocker(tx, project, project.publishedVersion, taxableMinor)) {
        throw new RedemptionError("This project can't be redeemed at its price at the moment.");
      }
      grossMinor = price.amountMinor;
      sellerOrganizationId = project.organizationId;
      commissionBps = sellerCommissionBps(project.organization) ?? defaultCommissionBps;
      title = project.title;
      projectVersionId = project.publishedVersion.id;
    }

    if (sellerOrganizationId === license.organizationId) {
      throw new RedemptionError("This item is your organisation's own, so its credit can't pay for it.");
    }

    // A redemption is a purchase from the pool, so, like checkout, it needs something to pay
    // (`pool_redemptions_amount_positive`).
    if (grossMinor <= 0n) {
      throw new RedemptionError(
        "This item has no price, so it can't be taken from the credit pool. Contact your admin.",
      );
    }

    const redemptions = await tx.poolRedemption.aggregate({
      where: { licenseId: license.id },
      _sum: { amountMinor: true },
    });
    const consumed = redemptions._sum.amountMinor ?? 0n;
    const funds = poolFundsMinor(
      await settledOnLicenseMinor(tx, license.id),
      license.creditAllowanceMinor,
    );
    if (!canAfford(funds, consumed, grossMinor)) {
      throw new RedemptionError(
        "Insufficient pool balance for this item — contact your admin.",
      );
    }

    // Per-user double-redeem guard is also enforced by the unique constraints.
    const redemption = await tx.poolRedemption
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
    let projectRunId: string | null = null;
    if (input.itemType === "COURSE") {
      // The licence's own grant, beside any the learner already holds: it ends with the licence and
      // takes nothing else with it.
      const enrollment = await grantCourseAccess(tx, {
        userId: input.userId,
        courseId: input.courseId!,
        grant: { source: "ORG_LICENSE", licenseId: license.id },
        expiresAt: license.endsAt,
      });
      enrollmentId = enrollment.id;
    } else {
      // One run per redemption, and every redemption is paid from the pool at the catalogue price, so
      // a pool needs no cap like a programme licence's (`fanout.ts`): the money is the cap.
      const run = await tx.projectRun.create({
        data: {
          sellerOrganizationId,
          projectId: input.projectId!,
          userId: input.userId,
          source: "ORG_LICENSE",
          licenseId: license.id,
          requestedMentorLevel: null,
          projectVersionId: projectVersionId!,
        },
      });
      projectRunId = run.id;
    }
    await tx.poolRedemption.update({
      where: { id: redemption.id },
      data: { enrollmentId, projectRunId },
    });

    // The seller earns what a retail sale of the same item pays; the pool's cash and GST were
    // posted when the licence was paid, so the share moves out of platform revenue. For the platform's
    // own items there is no share to move, and nothing is posted.
    const economics = computeRedemptionEconomics({ grossMinor, gstRateBps, commissionBps });
    await postLedgerTransaction(tx, {
      kind: "POOL_REDEMPTION",
      idempotencyKey: ledgerKeys.poolRedemption(redemption.id),
      currency: license.currency,
      lines: poolRedemptionRecipe({
        sellerOrganizationId,
        sellerEarningsMinor: economics.sellerEarningsMinor,
      }),
      poolRedemptionId: redemption.id,
      projectRunId: projectRunId ?? undefined,
      memo: `Credit-pool redemption: ${title}`,
    });

    return { redemptionId: redemption.id, enrollmentId, projectRunId, title };
  });
}
