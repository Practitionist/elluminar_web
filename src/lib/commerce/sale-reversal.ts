import "server-only";

import type { OrderItem, Prisma } from "@/generated/prisma/client";
import { postLedgerTransaction, type LedgerPosting } from "@/lib/commerce/ledger";
import { refundRecipe } from "@/lib/commerce/ledger-recipes";
import { revokeCredentialsEarnedThrough } from "@/lib/credentials/revoke";
import { revokeCourseAccess } from "@/lib/learning/access-grants";
import { endRunWork, UNFINISHED_RUN_STATUSES } from "@/lib/learning/project-runs";

type Tx = Prisma.TransactionClient;

/**
 * Takes back one order item whose money went back to the buyer, by a refund or by a lost dispute: what
 * it opened ends and the sale is posted in reverse. The caller has claimed the refund or the dispute in
 * this transaction, so it runs once. Returns whether it was a project that had already had its verdict:
 * that run and its credential stand, and a person should know.
 */
export async function reverseOrderItem(
  tx: Tx,
  item: OrderItem,
  posting: Omit<LedgerPosting, "lines" | "orderItemId">,
): Promise<{ runAlreadyDecided: boolean }> {
  await tx.orderItem.update({
    where: { id: item.id },
    data: { fulfillmentStatus: "REFUNDED" },
  });
  let endedRuns = 0;
  // Only an unfinished run ends. A PASSED run must never be overwritten (its credential stands).
  // Completed reviews and the mentor fees they earned stay: the platform bears them.
  if (item.itemType === "PROJECT") {
    const ended = await tx.projectInstance.updateManyAndReturn({
      where: { orderItemId: item.id, status: { in: UNFINISHED_RUN_STATUSES } },
      data: { status: "REFUNDED" },
      select: { id: true },
    });
    endedRuns = ended.length;
    await endRunWork(
      tx,
      ended.map((run) => run.id),
    );
  } else {
    // Only this purchase's grant ends: a licence, subscription or programme that also opens the
    // course keeps it open. A certificate earned only through the purchase goes with it.
    await revokeCourseAccess(tx, { orderItemId: item.id }, "REFUNDED");
    await revokeCredentialsEarnedThrough(tx, item.id);
  }
  await postLedgerTransaction(tx, { ...posting, lines: refundRecipe(item), orderItemId: item.id });
  return { runAlreadyDecided: item.itemType === "PROJECT" && endedRuns !== 1 };
}

/** The order's status after some of its items were taken back. */
export async function restateOrder(tx: Tx, orderId: string) {
  const remaining = await tx.orderItem.count({
    where: { orderId, fulfillmentStatus: { not: "REFUNDED" } },
  });
  await tx.order.update({
    where: { id: orderId },
    data: { status: remaining === 0 ? "REFUNDED" : "PARTIALLY_REFUNDED" },
  });
}

/** An order item as a line of its credit note. */
export const itemLine = (item: OrderItem) => ({
  orderItemId: item.id,
  description: item.titleSnapshot,
  quantity: item.quantity,
  totalMinor: item.totalMinor,
  taxMinor: item.taxMinor,
  taxRateBps: item.taxRateBps,
});
