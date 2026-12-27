import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { MentorLevel, ProductType } from "@/generated/prisma/enums";
import { canSell } from "@/lib/auth/tenant-access";
import { db } from "@/lib/db";
import { cohortClosedMessage, cohortSaleBlocker } from "@/lib/commerce/cohort-seats";
import { sellerCommissionBps } from "@/lib/commerce/commission";
import { COUPON_NOT_FOR_THIS_CART, couponProblem } from "@/lib/commerce/coupon-problem";
import { effectiveGstRateBps } from "@/lib/commerce/gst";
import { itemTypeOf } from "@/lib/commerce/item-type";
import { OWN_LIST_PRICE } from "@/lib/commerce/list-price";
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
 * from an organization the platform has approved to sell. Listing pages filter on the same
 * facts, but an id can be posted without ever loading a listing.
 */
function isPurchasable(product: {
  status: string;
  visibility: string;
  organization: Parameters<typeof canSell>[0] | null;
}) {
  return (
    product.status === "PUBLISHED" &&
    product.visibility !== "PRIVATE" &&
    product.organization !== null &&
    canSell(product.organization)
  );
}

const NO_PROJECT_PRICE = "This project has no price at that mentor level, so it can't be bought.";

const COHORT_ONLY = "That course is taught in cohorts only. Choose a cohort on its page.";

/** The price of a project at exactly the mentor level chosen. A level without one is not for sale. */
function findProjectPrice(projectId: string, mentorLevel: MentorLevel | null) {
  return db.price.findFirst({
    where: { productId: projectId, ...OWN_LIST_PRICE, mentorLevel },
  });
}

/** Returns a user-facing reason when the target cannot be bought, else null. */
export async function assertPurchasable(target: {
  courseId?: string;
  cohortId?: string;
  projectId?: string;
  mentorLevel?: MentorLevel;
}): Promise<string | null> {
  const load = (id: string, type: ProductType) =>
    db.product.findUnique({ where: { id, type }, include: PRICED_PRODUCT });
  if (target.cohortId) {
    const cohort = await db.cohort.findUnique({
      where: { id: target.cohortId },
      select: { courseId: true, name: true, status: true, startsAt: true, enrollmentClosesAt: true },
    });
    const product = cohort && (await load(cohort.courseId, "COURSE"));
    if (!product || !isPurchasable(product)) return "That cohort isn't available.";
    const closed = cohortSaleBlocker(cohort);
    if (closed) return cohortClosedMessage(cohort.name, closed);
  } else if (target.courseId) {
    const product = await load(target.courseId, "COURSE");
    if (!product || !isPurchasable(product)) return "That course isn't available.";
    if (!product.course?.selfPacedEnabled) return COHORT_ONLY;
  } else if (target.projectId) {
    const product = await load(target.projectId, "PROJECT");
    if (!product?.project || !product.publishedVersion || !isPurchasable(product)) {
      return "That project isn't available.";
    }
    if (isProjectComingSoon(product.project)) return PROJECT_COMING_SOON_MESSAGE;
    const price = await findProjectPrice(product.id, target.mentorLevel ?? null);
    if (!price) return NO_PROJECT_PRICE;
    const { taxableMinor } = taxFromInclusive(price.amountMinor, await getGstRateBps());
    if (await projectNetBlocker(db, product.project, product.publishedVersion, taxableMinor)) {
      return PROJECT_PRICE_REFUSED;
    }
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
  productId: string;
  productType: ProductType;
  cohortId: string | null;
  mentorLevel?: MentorLevel | null;
  /** What the project is sold with; the price is judged against the same version. */
  projectVersionId?: string;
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

const PRICED_PRODUCT = {
  organization: true,
  publishedVersion: true,
  course: { select: { selfPacedEnabled: true, refundWindowDays: true } },
  project: { select: { tier: true, defenseRequired: true, refundableUntilKickoff: true } },
} satisfies Prisma.ProductInclude;

const PRICED_ITEM = {
  product: { include: PRICED_PRODUCT },
  cohort: { select: { id: true, name: true, status: true, startsAt: true, enrollmentClosesAt: true } },
} satisfies Prisma.CartItemInclude;

type PricedItem = Pick<
  Prisma.CartItemGetPayload<{ include: typeof PRICED_ITEM }>,
  "id" | "product" | "cohort" | "mentorLevel"
>;

type PricingOptions = { userId?: string; couponCode?: string };

/** Prices everything in a cart. */
export async function resolveCartPricing(cartId: string, opts: PricingOptions) {
  const items = await db.cartItem.findMany({
    where: { cartId },
    orderBy: { addedAt: "asc" },
    include: PRICED_ITEM,
  });
  return resolvePricing(items, opts);
}

/** Prices what one of the buyer's own orders holds, as the lists are today: for paying that order later. */
export async function resolveOrderPricing(orderId: string, userId: string, couponCode?: string) {
  const items = await db.orderItem.findMany({
    where: { orderId, order: { userId } },
    include: PRICED_ITEM,
  });
  return resolvePricing(items, { userId, couponCode });
}

/** A course or cohort bought by itself, with no cart: the "Enrol for free" button. */
export type SingleItem = { courseId: string } | { cohortId: string };

/** Prices one course or cohort by the same rules as a cart that holds only that. */
export async function resolveItemPricing(target: SingleItem, opts: PricingOptions) {
  const cohort =
    "cohortId" in target
      ? await db.cohort.findUnique({ where: { id: target.cohortId } })
      : null;
  const courseId = "courseId" in target ? target.courseId : cohort?.courseId;
  const product = courseId
    ? await db.product.findUnique({
        where: { id: courseId, type: "COURSE" },
        include: PRICED_PRODUCT,
      })
    : null;
  const items = product
    ? [{ id: cohort?.id ?? product.id, product, cohort, mentorLevel: null }]
    : [];
  return resolvePricing(items, opts);
}

/**
 * Resolves each item to a Price row + display info + seller economics snapshot
 * inputs, and runs the pure totals math.
 */
async function resolvePricing(items: PricedItem[], opts: PricingOptions) {
  const resolved: ResolvedLine[] = [];
  const unavailable: UnavailableLine[] = [];
  for (const { id: cartItemId, product, cohort, mentorLevel } of items) {
    const itemType = itemTypeOf({ productType: product.type, cohortId: cohort?.id });
    // As the buyer sees it, and as it is printed: a seat names its cohort.
    const title = cohort ? `${product.title} — ${cohort.name}` : product.title;
    const refuse = (reason = NOT_FOR_SALE) =>
      unavailable.push({ cartItemId, itemType, title, reason });
    // A PLAN is activated by subscribing on the pricing page, never by a cart checkout.
    if (product.type === "PLAN" || !product.organization) continue;
    const { course, project, publishedVersion, organization } = product;
    const sold = {
      cartItemId,
      itemType,
      title,
      productId: product.id,
      productType: product.type,
      cohortId: cohort?.id ?? null,
      sellerOrganizationId: product.organizationId,
      commissionBps: sellerCommissionBps(organization),
    };
    if (course) {
      if (!cohort && !course.selfPacedEnabled) {
        refuse(COHORT_ONLY);
        continue;
      }
      const closed = cohort && cohortSaleBlocker(cohort);
      if (closed) {
        refuse(cohortClosedMessage(cohort.name, closed));
        continue;
      }
      // Exactly the cohort's price for a seat, and exactly the course's own without one.
      const price = isPurchasable(product)
        ? await db.price.findFirst({
            where: { ...OWN_LIST_PRICE, productId: product.id, cohortId: cohort?.id ?? null },
          })
        : null;
      if (!price) {
        refuse();
        continue;
      }
      resolved.push({
        ...sold,
        unitAmountMinor: price.amountMinor,
        detail: cohort
          ? `Live cohort seat · starts ${formatIstDate(cohort.startsAt)}`
          : `Self-paced course · ${organization.displayName}`,
        priceId: price.id,
        refundWindowDays: course.refundWindowDays,
        refundableUntilKickoff: false,
      });
    } else if (project) {
      if (!publishedVersion || !isPurchasable(product)) {
        refuse();
        continue;
      }
      const comingSoon = isProjectComingSoon(project);
      const price = comingSoon ? null : await findProjectPrice(product.id, mentorLevel);
      if (!price) {
        refuse(comingSoon ? PROJECT_COMING_SOON_MESSAGE : NO_PROJECT_PRICE);
        continue;
      }
      resolved.push({
        ...sold,
        projectTier: project.tier,
        unitAmountMinor: price.amountMinor,
        detail: `${project.tier.toLowerCase()} project · mentor-reviewed${mentorLevel ? ` · ${mentorLevel.toLowerCase()} mentor` : ""}`,
        priceId: price.id,
        refundWindowDays: 0,
        refundableUntilKickoff: project.refundableUntilKickoff,
        mentorLevel,
        projectVersionId: publishedVersion.id,
      });
    }
  }

  const found = opts.couponCode ? await loadCoupon(opts.couponCode, opts.userId) : null;
  let coupon = found?.coupon ?? null;

  const entitlements = await getActiveLearnerEntitlements(opts.userId);
  const settings = await getPlatformSettings();
  const gstRateBps = settings.gstRateBps;
  const quote = (lines: ResolvedLine[]) =>
    computeCartTotals({ lines, entitlements, coupon, gstRateBps });
  let totals = quote(resolved);

  let couponRefusal: string | null = null;
  if (opts.couponCode) {
    couponRefusal = found
      ? couponProblem(
          found.row,
          {
            baseMinor: totals.couponBaseMinor,
            discountMinor: totals.lines.reduce((sum, l) => sum + l.couponDiscountMinor, 0n),
            usedByAll: found.usedByAll,
            usedByUser: found.usedByUser,
          },
          new Date(),
        )
      : COUPON_NOT_FOR_THIS_CART;
    if (couponRefusal && coupon) {
      coupon = null;
      totals = quote(resolved);
    }
  }

  // Judged on what is really paid, so a discount cannot take a project below its reviews' cost.
  const refused = new Set<string>();
  for (const line of totals.lines) {
    const product = items.find((i) => i.id === line.cartItemId)?.product;
    if (!product?.project || !product.publishedVersion) continue;
    const { project, publishedVersion: version } = product;
    if (!(await projectNetBlocker(db, project, version, line.taxableMinor))) continue;
    refused.add(line.cartItemId);
    const withoutCoupon = taxFromInclusive(line.netMinor + line.couponDiscountMinor, gstRateBps);
    const couponIsWhy =
      line.couponDiscountMinor > 0n &&
      !(await projectNetBlocker(db, project, version, withoutCoupon.taxableMinor));
    unavailable.push({
      cartItemId: line.cartItemId,
      itemType: line.itemType,
      title: product.title,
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
    /** Why the code that was asked for gives nothing; null when it applies or none was given. */
    couponRefusal,
    appliedEntitlement: Boolean(
      entitlements &&
      (entitlements.alaCarteDiscountBps > 0 || entitlements.capstoneDiscountBps > 0),
    ),
    lines: totals.lines.map((l) => ({ ...l, ...lineMeta.get(l.cartItemId)! })),
    unavailable,
  };
}

/**
 * The active coupon with this code and its uses so far, or null. The uses are a quote, not the
 * decision: checkout counts again under the coupon's row lock.
 */
async function loadCoupon(code: string, userId: string | undefined) {
  // Not Prisma's insensitive `equals`, which is an ILIKE: `%` in a code would match every coupon.
  const [match] = await db.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "coupons" WHERE lower("code") = lower(${code}) AND "active"`;
  if (!match) return null;
  const row = await db.coupon.findUniqueOrThrow({
    where: { id: match.id },
    include: { scopeItems: true },
  });
  // The caller's own unpaid order is left out, so the cart keeps showing the discount they are about
  // to pay with.
  const usedByAll = await db.couponRedemption.count({
    where: {
      couponId: row.id,
      order: couponUsedByOrderWhere(),
      ...(userId ? { NOT: { userId, order: { status: "PENDING_PAYMENT" } } } : {}),
    },
  });
  const usedByUser = userId
    ? await db.couponRedemption.count({
        where: {
          couponId: row.id,
          userId,
          order: { status: { in: ["PAID", "PARTIALLY_REFUNDED"] } },
        },
      })
    : 0;
  const scope = row.scopeItems;
  const coupon: CouponInput & { id: string; code: string } = {
    id: row.id,
    code: row.code,
    discountType: row.discountType,
    percentBps: row.percentBps,
    amountMinor: row.amountMinor,
    itemTypes: scope.flatMap((s) => (s.kind === "ITEM_TYPE" && s.itemType ? [s.itemType] : [])),
    // `Coupon.organizationId` is the authority; ORGANIZATION scope items only narrow a
    // platform coupon. An organization's coupon can never be widened by its scope.
    sellerOrganizationIds: row.organizationId
      ? [row.organizationId]
      : scope.flatMap((s) =>
          s.kind === "ORGANIZATION" && s.organizationId ? [s.organizationId] : [],
        ),
    productIds: scope.flatMap((s) => (s.kind === "PRODUCT" && s.productId ? [s.productId] : [])),
    minSubtotalMinor: row.minSubtotalMinor,
  };
  return { row, coupon, usedByAll, usedByUser };
}

export type CartPricing = Awaited<ReturnType<typeof resolveCartPricing>>;
