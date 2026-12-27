import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { liveGrantWhere } from "@/lib/learning/enrollment";
import { UNFINISHED_RUN_STATUSES } from "@/lib/learning/project-runs";

/**
 * The order through which this person already has what a line sells, or null when they may buy it. The one rule for the
 * checkout, which refuses such a line, and for a payment that arrives late, which is then returned. Read it under the
 * buyer's lock (`lockBuyer`): both take it first.
 *
 * - A course or a cohort seat: while a purchase of it is open. After a refund it can be bought again.
 * - A project: while a run they bought is not over. After a pass, a fail or a refund it can be bought again.
 *
 * What a licence, a programme or a membership gives is not a purchase and never stands in the way of one.
 */
export async function owningOrderId(
  client: Pick<Prisma.TransactionClient, "enrollmentGrant" | "projectRun">,
  userId: string,
  line: { productType: string; productId: string; cohortId: string | null },
): Promise<string | null> {
  const orderOf = { orderItem: { select: { orderId: true } } } as const;
  if (line.productType === "PROJECT") {
    const run = await client.projectRun.findFirst({
      where: {
        userId,
        projectId: line.productId,
        source: "PURCHASE",
        status: { in: UNFINISHED_RUN_STATUSES },
      },
      select: orderOf,
    });
    return run?.orderItem?.orderId ?? null;
  }
  if (line.productType !== "COURSE") return null;
  const grant = await client.enrollmentGrant.findFirst({
    where: {
      source: "PURCHASE",
      ...liveGrantWhere(),
      enrollment: { userId, courseId: line.productId, cohortId: line.cohortId },
    },
    select: orderOf,
  });
  return grant?.orderItem?.orderId ?? null;
}

/** What the checkout says about such a line. */
export const alreadyBought = (line: { productType: string; title: string }) =>
  line.productType === "PROJECT"
    ? `You already bought ${line.title}, and it isn't finished yet. Remove it from your cart.`
    : `You already own ${line.title}. Remove it from your cart.`;
