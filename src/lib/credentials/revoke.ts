import "server-only";

import type { EnrollmentGrant, Prisma } from "@/generated/prisma/client";
import { isGrantLive } from "@/lib/learning/enrollment";

/** The verification page says "refunded" for this reason, and names no other. Also what marks a certificate that buying again may restore. */
export const REFUND_REVOKE_REASON = "The purchase it was earned through was refunded";

type GrantWindow = Pick<EnrollmentGrant, "startsAt" | "expiresAt" | "revokedAt" | "revokeReason">;

/**
 * Whether a certificate stands without the refunded purchase: some other grant opens the course now,
 * or opened it when the certificate was issued and was not itself refunded.
 */
export function earnedWithoutRefundedPurchase(
  otherGrants: GrantWindow[],
  issuedAt: Date,
  now = new Date(),
): boolean {
  return otherGrants.some((g) => {
    if (isGrantLive(g, now)) return true;
    const wasLiveAtIssue = isGrantLive(
      { ...g, revokedAt: g.revokedAt && g.revokedAt > issuedAt ? null : g.revokedAt },
      issuedAt,
    );
    return wasLiveAtIssue && g.revokeReason !== "REFUNDED";
  });
}

/** Revokes the course certificates earned only through a refunded order item. */
export async function revokeCredentialsEarnedThrough(
  tx: Prisma.TransactionClient,
  orderItemId: string,
): Promise<number> {
  const credentials = await tx.credential.findMany({
    where: {
      kind: "COURSE",
      revokedAt: null,
      enrollment: { grants: { some: { orderItemId } } },
    },
    select: { id: true, issuedAt: true, enrollment: { select: { grants: true } } },
  });
  let revoked = 0;
  for (const c of credentials) {
    const others = (c.enrollment?.grants ?? []).filter((g) => g.orderItemId !== orderItemId);
    if (earnedWithoutRefundedPurchase(others, c.issuedAt)) continue;
    const { count } = await tx.credential.updateMany({
      where: { id: c.id, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: REFUND_REVOKE_REASON },
    });
    revoked += count;
  }
  return revoked;
}
