import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { CohortStatus } from "@/generated/prisma/enums";

/**
 * Finite things a checkout can take: cohort seats and coupon uses. An unpaid order holds what is in
 * it until `Order.expiresAt`; paying turns the hold into access or a redemption, and expiry frees it
 * without a job. Every count is made under a row lock on the thing being counted, in the transaction
 * that adds to it, so two checkouts cannot both take the last one.
 */

type Tx = Prisma.TransactionClient;

/** Holds the buyer until the transaction ends, so two of their clicks take turns. The first lock of a checkout. */
export async function lockBuyer(tx: Tx, userId: string) {
  await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId}::uuid FOR NO KEY UPDATE`;
}

export type CohortSeats = {
  name: string;
  status: CohortStatus;
  capacity: number | null;
  startsAt: Date;
  enrollmentClosesAt: Date | null;
  /** People other than `userId` who have a seat or are holding one. */
  taken: number;
};

/**
 * Locks a cohort and counts the people in it. A refunded or revoked seat has no live grant, so it is
 * free. The caller's own hold is left out: a person takes one seat however many checkouts they open.
 */
export async function lockCohortSeats(
  tx: Tx,
  cohortId: string,
  userId: string,
): Promise<CohortSeats | null> {
  const [cohort] = await tx.$queryRaw<Array<Omit<CohortSeats, "taken">>>`
    SELECT "name", "status"::text AS "status", "capacity", "starts_at" AS "startsAt",
           "enrollment_closes_at" AS "enrollmentClosesAt"
    FROM "cohorts" WHERE "id" = ${cohortId}::uuid FOR UPDATE`;
  return cohort ? { ...cohort, taken: await countSeatsTaken(tx, cohortId, userId) } : null;
}

/**
 * The people who have a seat or hold one in an open checkout, without `exceptUserId`. Only a hint unless the cohort is locked
 * (`lockCohortSeats`).
 */
export async function countSeatsTaken(
  client: Pick<Tx, "$queryRaw">,
  cohortId: string,
  exceptUserId: string | null = null,
): Promise<number> {
  // One statement, so an order that is paid while we count is seen once: as a hold or as a grant.
  const [row] = await client.$queryRaw<Array<{ taken: number }>>`
    SELECT count(*)::int AS "taken" FROM (
      SELECT e."user_id" FROM "enrollments" e
       WHERE e."cohort_id" = ${cohortId}::uuid AND EXISTS (
         SELECT 1 FROM "enrollment_grants" g
          WHERE g."enrollment_id" = e."id" AND g."revoked_at" IS NULL
            AND (g."expires_at" IS NULL OR g."expires_at" > now()))
      UNION
      SELECT o."user_id" FROM "order_items" i JOIN "orders" o ON o."id" = i."order_id"
       WHERE i."cohort_id" = ${cohortId}::uuid
         AND o."status" = 'PENDING_PAYMENT' AND o."expires_at" > now()
    ) holders WHERE holders."user_id" IS DISTINCT FROM ${exceptUserId}::uuid`;
  return row?.taken ?? 0;
}

/** Unpaid orders still inside their hold. */
function openOrderWhere(now = new Date()) {
  return {
    status: "PENDING_PAYMENT",
    expiresAt: { gt: now },
  } satisfies Prisma.OrderWhereInput;
}

/** Orders that use up a coupon: paid ones, and unpaid ones still inside their hold. */
export function couponUsedByOrderWhere(now = new Date()): Prisma.OrderWhereInput {
  return {
    OR: [
      { status: { in: ["PAID", "PARTIALLY_REFUNDED"] } },
      openOrderWhere(now),
    ],
  };
}

/**
 * Whether this person has another unpaid order open that uses the coupon. One at a time, whatever the
 * coupon's cap per person: the provider can still capture an order after its hold ends, so every order
 * opened is a use that may arrive late. Read it under the coupon's lock.
 */
export async function hasOpenCouponOrder(tx: Tx, couponId: string, userId: string) {
  const open = await tx.couponRedemption.count({
    where: { couponId, userId, order: openOrderWhere() },
  });
  return open > 0;
}

/**
 * An order item that is off sale now: staff took its course or project down after the order was placed, since only
 * something published can be ordered, or its cohort was cancelled. A cohort that has started meanwhile is not in here: a
 * seat that was ordered in time is honoured.
 */
export const offSaleItemWhere = {
  // A seat is a line of its course. A plan is no part of an order.
  OR: [
    { product: { type: { not: "PLAN" }, status: { not: "PUBLISHED" } } },
    { cohort: { status: "CANCELLED" } },
  ],
} satisfies Prisma.OrderItemWhereInput;

/**
 * This person's unpaid orders that hold the coupon or a seat in one of the cohorts and sell something that is off sale
 * now, or a project version that is no longer the one on sale. They cannot be handed back, and would only stand in the way of a new order.
 */
export async function outdatedOpenOrders(
  tx: Pick<Prisma.TransactionClient, "order">,
  userId: string,
  held: { couponId: string | null; cohortIds: string[] },
) {
  const orders = await tx.order.findMany({
    where: {
      userId,
      ...openOrderWhere(),
      OR: [
        ...(held.couponId ? [{ couponId: held.couponId }] : []),
        { items: { some: { cohortId: { in: held.cohortIds } } } },
      ],
    },
    orderBy: { id: "asc" },
    select: {
      id: true,
      payments: { select: { status: true, mode: true, providerOrderRef: true } },
      items: {
        select: {
          projectVersionId: true,
          product: { select: { type: true, publishedVersionId: true } },
        },
      },
      _count: { select: { items: { where: offSaleItemWhere } } },
    },
  });
  return orders.filter(
    (o) =>
      o._count.items > 0 ||
      o.items.some(
        (i) => i.product.type === "PROJECT" && i.product.publishedVersionId !== i.projectVersionId,
      ),
  );
}

/**
 * Ends the hold of an unpaid order: its coupon use and seats are free. EXPIRED and not CANCELLED, so money that
 * arrives after all is honoured or returned like any late payment (`fulfillCapturedPayment`).
 */
export async function releaseUnpaidOrder(tx: Tx, orderId: string, userId: string) {
  await tx.order.updateMany({
    where: {
      id: orderId,
      userId,
      status: "PENDING_PAYMENT",
      payments: { every: { status: "CREATED" } },
    },
    data: { status: "EXPIRED" },
  });
}

/** Like `hasOpenCouponOrder`, for a cohort with a limited number of seats. Read it under the cohort's lock. */
export async function hasOpenCohortOrder(tx: Pick<Tx, "orderItem">, cohortId: string, userId: string) {
  return (await tx.orderItem.count({ where: { cohortId, order: { userId, ...openOrderWhere() } } })) > 0;
}

export type CouponUsage = {
  maxRedemptions: number | null;
  maxPerUser: number;
  usedByAll: number;
  usedByUser: number;
};

/** Locks a coupon and counts its uses, leaving out `exceptOrderId` (the order being fulfilled). `usable`: not stopped, not over. */
export async function lockCouponUsage(
  tx: Tx,
  couponId: string,
  userId: string,
  exceptOrderId?: string,
): Promise<CouponUsage & { usable: boolean }> {
  const [coupon] = await tx.$queryRaw<
    Array<{ maxRedemptions: number | null; maxPerUser: number; active: boolean; endsAt: Date | null }>
  >`
    SELECT "max_redemptions" AS "maxRedemptions", "max_per_user" AS "maxPerUser", "active", "ends_at" AS "endsAt"
    FROM "coupons" WHERE "id" = ${couponId}::uuid FOR UPDATE`;
  if (!coupon) throw new Error(`coupon ${couponId} not found`);
  const used = {
    couponId,
    order: couponUsedByOrderWhere(),
    ...(exceptOrderId ? { orderId: { not: exceptOrderId } } : {}),
  };
  const usedByAll = await tx.couponRedemption.count({ where: used });
  const usedByUser = await tx.couponRedemption.count({ where: { ...used, userId } });
  const { active, endsAt, ...caps } = coupon;
  return { ...caps, usable: active && (endsAt === null || endsAt > new Date()), usedByAll, usedByUser };
}

/** Which cap, if any, one more use would break. */
export function couponCapReached(usage: CouponUsage): "user" | "total" | null {
  if (usage.usedByUser >= usage.maxPerUser) return "user";
  if (usage.maxRedemptions != null && usage.usedByAll >= usage.maxRedemptions) return "total";
  return null;
}
