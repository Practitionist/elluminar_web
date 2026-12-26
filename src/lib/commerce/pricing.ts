import "server-only";

import type { MentorLevel } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { sellerCommissionBps } from "@/lib/commerce/commission";
import { effectiveGstRateBps } from "@/lib/commerce/gst";
import {
  isProjectComingSoon,
  PROJECT_COMING_SOON_MESSAGE,
} from "@/lib/commerce/project-availability";
import {
  PROJECT_COUPON_REFUSED,
  PROJECT_PRICE_REFUSED,
  projectNetBlocker,
} from "@/lib/commerce/project-price-floor";
import { couponUsedByOrderWhere } from "@/lib/commerce/reservations";
import { computeCartTotals, type CouponInput, type PricedLineInput } from "@/lib/commerce/totals";
import { formatIstDate } from "@/lib/ist";
import { runTerms } from "@/lib/learning/review-rounds";
import { taxFromInclusive } from "@/lib/money";
import {
  learnerEntitlementsFromPlan,
  type LearnerEntitlements,
} from "@/lib/validation/entitlements";

/**
 * The one settings row (id 1). Money paths refuse to guess its values when it is missing.
 * `gstRateBps` is the rate in force: 0 while the platform is not registered for GST.
 */
export async function getPlatformSettings() {
  const row = await db.platformSettings.findUnique({ where: { id: 1 } });
  if (!row)
    throw new Error("PlatformSettings row 1 is missing; run the seed before taking payments");
  return { ...row, gstRateBps: effectiveGstRateBps(row) };
}

export async function getGstRateBps(): Promise<number> {
  return (await getPlatformSettings()).gstRateBps;
}

/**
 * Renewal is charged at period end and the `subscription.charged` webhook
 * extends the period shortly after; the grace keeps a paying member from
 * flickering out of access in between.
 */
export const SUBSCRIPTION_GRACE_MS = 3 * 86400_000;

/**
 * A subscription that currently entitles its owner. Status alone is not
 * enough: nothing flips an ACTIVE row whose renewal events never arrive, so the
 * paid-for period is checked too.
 */
export function liveSubscriptionWhere(userId: string, now = new Date()) {
  return {
    userId,
    status: { in: ["ACTIVE", "TRIALING"] as ("ACTIVE" | "TRIALING")[] },
    currentPeriodEnd: { gt: new Date(now.getTime() - SUBSCRIPTION_GRACE_MS) },
  };
}

export async function getActiveLearnerEntitlements(
  userId: string | undefined,
): Promise<LearnerEntitlements | null> {
  if (!userId) return null;
  const sub = await db.subscription.findFirst({
    where: liveSubscriptionWhere(userId),
    include: { plan: true },
    orderBy: { createdAt: "desc" },
  });
  if (!sub || sub.plan.audience !== "LEARNER") return null;
  return learnerEntitlementsFromPlan(sub.plan);
}

/**
 * What may be sold: published, not private (private items are programme-only),
 * from a seller the platform has approved. Listing pages filter on the same
 * facts, but an id can be posted without ever loading a listing.
 */
function isPurchasable(item: {
  status: string;
  visibility: string;
  organization: { status: string };
}) {
  return (
    item.status === "PUBLISHED" &&
    item.visibility !== "PRIVATE" &&
    item.organization.status === "APPROVED"
  );
}

const NO_PROJECT_PRICE = "This project has no price at that mentor level, so it can't be bought.";

/** The price of a project at exactly the mentor level chosen. A level without one is not for sale. */
function findProjectPrice(projectId: string, mentorLevel: MentorLevel | null) {
  return db.price.findFirst({
    where: { projectId, currency: "INR", region: null, active: true, mentorLevel },
  });
}

/** Returns a user-facing reason when the target cannot be bought, else null. */
export async function assertPurchasable(target: {
  courseId?: string;
  cohortId?: string;
  projectId?: string;
  mentorLevel?: MentorLevel;
}): Promise<string | null> {
  const select = {
    status: true,
    visibility: true,
    organization: { select: { status: true } },
  } as const;
  if (target.cohortId) {
    const cohort = await db.cohort.findUnique({
      where: { id: target.cohortId },
      select: { course: { select } },
    });
    if (!cohort || !isPurchasable(cohort.course)) return "That cohort isn't available.";
  } else if (target.courseId) {
    const course = await db.course.findUnique({ where: { id: target.courseId }, select });
    if (!course || !isPurchasable(course)) return "That course isn't available.";
  } else if (target.projectId) {
    const project = await db.project.findUnique({
      where: { id: target.projectId },
      select: { ...select, tier: true, defenseRequired: true, includedReviews: true },
    });
    if (!project || !isPurchasable(project)) return "That project isn't available.";
    if (isProjectComingSoon(project)) return PROJECT_COMING_SOON_MESSAGE;
    const price = await findProjectPrice(target.projectId, target.mentorLevel ?? null);
    if (!price) return NO_PROJECT_PRICE;
    const { taxableMinor } = taxFromInclusive(price.amountMinor, await getGstRateBps());
    if (await projectNetBlocker(db, project, taxableMinor)) return PROJECT_PRICE_REFUSED;
  }
  return null;
}

type ResolvedLine = PricedLineInput & {
  title: string;
  detail: string | null;
  sellerOrganizationId: string | null;
  priceId: string | null;
  /** `sellerCommissionBps`; null means the platform default. */
  commissionBps: number | null;
  refundWindowDays: number;
  refundableUntilKickoff: boolean;
  courseId?: string;
  cohortId?: string;
  projectId?: string;
  mentorLevel?: MentorLevel | null;
  /** What the project is sold with; the price is judged against the same number of reviews. */
  projectTerms?: ReturnType<typeof runTerms>;
};

/** A cart line that can no longer be bought. Checkout refuses while the cart holds one. */
export type UnavailableLine = {
  cartItemId: string;
  itemType: PricedLineInput["itemType"];
  title: string;
  reason: string;
};

/** Taken off sale, sent back for approval, or without a price since it was put in the cart. */
const NOT_FOR_SALE = "This isn't for sale at the moment.";

/**
 * Loads cart items, resolves each to a Price row + display info + seller
 * economics snapshot inputs, and runs the pure totals math.
 */
export async function resolveCartPricing(
  cartId: string,
  opts: { userId?: string; couponCode?: string },
) {
  const items = await db.cartItem.findMany({
    where: { cartId },
    orderBy: { addedAt: "asc" },
    include: {
      course: { include: { organization: true } },
      cohort: { include: { course: { include: { organization: true } } } },
      project: { include: { organization: true } },
      plan: true,
    },
  });

  const resolved: ResolvedLine[] = [];
  const unavailable: UnavailableLine[] = [];
  for (const item of items) {
    const refuse = (title: string, reason = NOT_FOR_SALE) =>
      unavailable.push({ cartItemId: item.id, itemType: item.itemType, title, reason });
    if (item.itemType === "COURSE" && item.course) {
      const price = isPurchasable(item.course)
        ? await db.price.findFirst({
            where: { courseId: item.courseId!, currency: "INR", region: null, active: true },
          })
        : null;
      if (!price) {
        refuse(item.course.title);
        continue;
      }
      resolved.push({
        cartItemId: item.id,
        itemType: "COURSE",
        unitAmountMinor: price.amountMinor,
        title: item.course.title,
        detail: `Self-paced course · ${item.course.organization.displayName}`,
        sellerOrganizationId: item.course.organizationId,
        priceId: price.id,
        commissionBps: sellerCommissionBps(item.course.organization),
        refundWindowDays: item.course.refundWindowDays,
        refundableUntilKickoff: false,
        courseId: item.courseId!,
      });
    } else if (item.itemType === "COHORT_SEAT" && item.cohort) {
      const price = isPurchasable(item.cohort.course)
        ? await db.price.findFirst({
            where: { cohortId: item.cohortId!, currency: "INR", region: null, active: true },
          })
        : null;
      if (!price) {
        refuse(`${item.cohort.course.title} — ${item.cohort.name}`);
        continue;
      }
      resolved.push({
        cartItemId: item.id,
        itemType: "COHORT_SEAT",
        unitAmountMinor: price.amountMinor,
        title: `${item.cohort.course.title} — ${item.cohort.name}`,
        detail: `Live cohort seat · starts ${formatIstDate(item.cohort.startsAt)}`,
        sellerOrganizationId: item.cohort.course.organizationId,
        priceId: price.id,
        commissionBps: sellerCommissionBps(item.cohort.course.organization),
        refundWindowDays: item.cohort.course.refundWindowDays,
        refundableUntilKickoff: false,
        cohortId: item.cohortId!,
        courseId: item.cohort.courseId,
      });
    } else if (item.itemType === "PROJECT" && item.project) {
      if (!isPurchasable(item.project)) {
        refuse(item.project.title);
        continue;
      }
      const { mentorLevel } = item;
      const comingSoon = isProjectComingSoon(item.project);
      const price = comingSoon ? null : await findProjectPrice(item.project.id, mentorLevel);
      if (!price) {
        refuse(item.project.title, comingSoon ? PROJECT_COMING_SOON_MESSAGE : NO_PROJECT_PRICE);
        continue;
      }
      resolved.push({
        cartItemId: item.id,
        itemType: "PROJECT",
        projectTier: item.project.tier,
        unitAmountMinor: price.amountMinor,
        title: item.project.title,
        detail: `${item.project.tier.toLowerCase()} project · mentor-reviewed${mentorLevel ? ` · ${mentorLevel.toLowerCase()} mentor` : ""}`,
        sellerOrganizationId: item.project.organizationId,
        priceId: price.id,
        commissionBps: sellerCommissionBps(item.project.organization),
        refundWindowDays: 0,
        refundableUntilKickoff: item.project.refundableUntilKickoff,
        projectId: item.projectId!,
        mentorLevel,
        projectTerms: runTerms(item.project),
      });
    }
    // PLAN items are activated via the pricing page subscribe flow, not cart checkout.
  }

  let coupon: (CouponInput & { id: string; code: string }) | null = null;
  if (opts.couponCode) {
    const row = await db.coupon.findFirst({
      where: { code: { equals: opts.couponCode, mode: "insensitive" }, active: true },
      include: { scopeItems: true },
    });
    if (row) {
      const now = new Date();
      const inWindow = (!row.startsAt || row.startsAt <= now) && (!row.endsAt || row.endsAt >= now);
      // A quote, not the decision: checkout counts again under the coupon's row lock. The caller's own
      // unpaid order is left out, so the cart keeps showing the discount they are about to pay with.
      const redemptions = await db.couponRedemption.count({
        where: {
          couponId: row.id,
          order: couponUsedByOrderWhere(now),
          ...(opts.userId
            ? { NOT: { userId: opts.userId, order: { status: "PENDING_PAYMENT" } } }
            : {}),
        },
      });
      const underCap = row.maxRedemptions == null || redemptions < row.maxRedemptions;
      const mine = opts.userId
        ? await db.couponRedemption.count({
            where: {
              couponId: row.id,
              userId: opts.userId,
              order: { status: { in: ["PAID", "PARTIALLY_REFUNDED"] } },
            },
          })
        : 0;
      const underUserCap = mine < row.maxPerUser;
      if (inWindow && underCap && underUserCap) {
        const scope = row.scopeItems;
        coupon = {
          id: row.id,
          code: row.code,
          discountType: row.discountType,
          percentBps: row.percentBps,
          amountMinor: row.amountMinor,
          itemTypes: scope.flatMap((s) =>
            s.kind === "ITEM_TYPE" && s.itemType ? [s.itemType] : [],
          ),
          // `Coupon.organizationId` is the authority; ORGANIZATION scope items only narrow a
          // platform coupon. An organization's coupon can never be widened by its scope.
          sellerOrganizationIds: row.organizationId
            ? [row.organizationId]
            : scope.flatMap((s) =>
                s.kind === "ORGANIZATION" && s.organizationId ? [s.organizationId] : [],
              ),
          targetIds: scope.flatMap((s) =>
            s.kind === "COURSE" && s.courseId
              ? [s.courseId]
              : s.kind === "PROJECT" && s.projectId
                ? [s.projectId]
                : s.kind === "PLAN" && s.planId
                  ? [s.planId]
                  : [],
          ),
          minSubtotalMinor: row.minSubtotalMinor,
        };
      }
    }
  }

  const entitlements = await getActiveLearnerEntitlements(opts.userId);
  const settings = await getPlatformSettings();
  const gstRateBps = settings.gstRateBps;
  const quote = (lines: ResolvedLine[]) =>
    computeCartTotals({ lines, entitlements, coupon, gstRateBps });
  let totals = quote(resolved);

  // Judged on what is really paid, so a discount cannot take a project below its reviews' cost.
  const refused = new Set<string>();
  for (const line of totals.lines) {
    const project = items.find((i) => i.id === line.cartItemId)?.project;
    if (line.itemType !== "PROJECT" || !project) continue;
    if (!(await projectNetBlocker(db, project, line.taxableMinor))) continue;
    refused.add(line.cartItemId);
    const withoutCoupon = taxFromInclusive(line.netMinor + line.couponDiscountMinor, gstRateBps);
    const couponIsWhy =
      line.couponDiscountMinor > 0n &&
      !(await projectNetBlocker(db, project, withoutCoupon.taxableMinor));
    unavailable.push({
      cartItemId: line.cartItemId,
      itemType: line.itemType,
      title: project.title,
      reason: couponIsWhy ? PROJECT_COUPON_REFUSED : PROJECT_PRICE_REFUSED,
    });
  }
  // Checkout refuses while anything is unavailable; the totals are of what is left.
  if (refused.size > 0) totals = quote(resolved.filter((l) => !refused.has(l.cartItemId)));

  const lineMeta = new Map(resolved.map((r) => [r.cartItemId, r]));
  return {
    ...totals,
    gstRateBps,
    defaultCommissionBps: settings.defaultCommissionBps,
    coupon,
    appliedEntitlement: Boolean(
      entitlements &&
      (entitlements.alaCarteDiscountBps > 0 || entitlements.capstoneDiscountBps > 0),
    ),
    lines: totals.lines.map((l) => ({ ...l, ...lineMeta.get(l.cartItemId)! })),
    unavailable,
  };
}

export type CartPricing = Awaited<ReturnType<typeof resolveCartPricing>>;
