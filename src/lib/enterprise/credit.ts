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
import { mentorWanted, notifyStaff } from "@/lib/observability/staff-notice";
import { Prisma } from "@/generated/prisma/client";
import { OWN_LIST_PRICE } from "@/lib/commerce/list-price";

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
    const isCourse = input.itemType === "COURSE";
    const id = isCourse ? input.courseId : input.projectId;
    if (!id) throw new RedemptionError(isCourse ? "Missing course." : "Missing project.");
    // Exactly the listing `/learn/org` offers. The id is caller-supplied, so status alone would let a
    // pool buy its way into a private or storefront-only course, or one of a seller who isn't approved.
    const product = await tx.product.findFirst({
      where: { id, type: input.itemType, ...LISTED_WHERE },
      include: {
        organization: true,
        publishedVersion: true,
        project: { select: { tier: true, defenseRequired: true } },
      },
    });
    const { organization, project, publishedVersion } = product ?? {};
    if (!product || !organization || (!isCourse && !(project && publishedVersion))) {
      throw new RedemptionError(isCourse ? "Course unavailable." : "Project unavailable.");
    }
    if (project && isProjectComingSoon(project)) throw new RedemptionError(PROJECT_COMING_SOON_MESSAGE);
    const price = await tx.price.findFirst({
      where: { productId: product.id, ...OWN_LIST_PRICE, mentorLevel: null },
    });
    if (!price) throw new RedemptionError(isCourse ? "Course has no price." : "Project has no price.");
    if (project && publishedVersion) {
      const { taxableMinor } = taxFromInclusive(price.amountMinor, gstRateBps);
      if (await projectNetBlocker(tx, project, publishedVersion, taxableMinor)) {
        throw new RedemptionError("This project can't be redeemed at its price at the moment.");
      }
    }
    const grossMinor = price.amountMinor;
    const sellerOrganizationId = organization.id;
    const commissionBps = sellerCommissionBps(organization) ?? defaultCommissionBps;
    const { title } = product;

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
          productType: product.type,
          productId: product.id,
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
    if (isCourse) {
      // The licence's own grant, beside any the learner already holds: it ends with the licence and
      // takes nothing else with it.
      const enrollment = await grantCourseAccess(tx, {
        userId: input.userId,
        courseId: product.id,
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
          projectId: product.id,
          userId: input.userId,
          source: "ORG_LICENSE",
          licenseId: license.id,
          requestedMentorLevel: null,
          projectVersionId: publishedVersion!.id,
        },
      });
      projectRunId = run.id;
      await notifyStaff(tx, mentorWanted([title]));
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
