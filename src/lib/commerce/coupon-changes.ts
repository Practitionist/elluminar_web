import "server-only";

import type { ActorKind } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";

/**
 * A coupon is stopped, or gets another end or number of uses. Its discount and what it is for never change, because orders
 * were made with them. An order keeps its coupon, also one that is not paid yet: only a new checkout asks again, under the
 * coupon's lock (`lockCouponUsage`). `organizationId` is whose coupon it has to be; null is the platform's own.
 */

type Change = { couponId: string; organizationId: string | null; actorId: string; actorKind: ActorKind };

/** For good. False when it is not theirs or was stopped before. */
export async function stopCoupon({ couponId, organizationId, actorId, actorKind }: Change): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const { count } = await tx.coupon.updateMany({
      where: { id: couponId, organizationId, active: true },
      data: { active: false },
    });
    if (count !== 1) return false;
    await writeAudit(tx, {
      actorId,
      actorKind,
      organizationId,
      action: "coupon.stopped",
      entityType: "Coupon",
      entityId: couponId,
      changes: [{ field: "active", before: "true", after: "false" }],
    });
    return true;
  });
}

type Limits = { endsAt: Date | null; maxRedemptions: number | null };

/** False when it is not theirs, was stopped, or is not as the person saw it. */
export async function changeCouponLimits(input: Change & { limits: Limits; seen: Limits }): Promise<boolean> {
  const { couponId, organizationId, actorId, actorKind, limits, seen } = input;
  return db.$transaction(async (tx) => {
    const { count } = await tx.coupon.updateMany({
      where: { id: couponId, organizationId, active: true, ...seen },
      data: limits,
    });
    if (count !== 1) return false;
    const changes = [
      { field: "endsAt", before: seen.endsAt?.toISOString() ?? null, after: limits.endsAt?.toISOString() ?? null },
      {
        field: "maxRedemptions",
        before: seen.maxRedemptions?.toString() ?? null,
        after: limits.maxRedemptions?.toString() ?? null,
      },
    ].filter((change) => change.before !== change.after);
    if (changes.length > 0) {
      await writeAudit(tx, {
        actorId, actorKind, organizationId, action: "coupon.limits_changed", entityType: "Coupon", entityId: couponId, changes,
      });
    }
    return true;
  });
}
