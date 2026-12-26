import "server-only";

import type { OrderItem, Prisma } from "@/generated/prisma/client";
import { stillSold } from "@/lib/commerce/dispute-hold";
import { postLedgerTransaction, type LedgerPosting } from "@/lib/commerce/ledger";
import { refundRecipe, type SaleSnapshot } from "@/lib/commerce/ledger-recipes";
import { revokeCredentialsEarnedThrough } from "@/lib/credentials/revoke";
import { revokeCourseAccess } from "@/lib/learning/access-grants";
import { endRunWork, UNFINISHED_RUN_STATUSES } from "@/lib/learning/project-runs";

type Tx = Prisma.TransactionClient;

/**
 * Takes back one order item whose money went back to the buyer, by a refund or by a lost dispute: what
 * it opened ends and `sale`, the item or the part of it that went back, is posted in reverse. Half a refund
 * ends the item as a whole one does. The caller has claimed the refund or the dispute in
 * this transaction, so it runs once. Returns whether it was a project that had already had its verdict:
 * that run and its credential stand, and a person should know.
 */
export async function reverseOrderItem(
  tx: Tx,
  item: OrderItem,
  sale: SaleSnapshot,
  posting: Omit<LedgerPosting, "lines" | "orderItemId">,
): Promise<{ runAlreadyDecided: boolean }> {
  const posted = { ...posting, lines: refundRecipe(sale), orderItemId: item.id };
  // Its half refund ended it already; now the bank took the other half.
  if (item.fulfillmentStatus === "REFUNDED") {
    await postLedgerTransaction(tx, posted);
    return { runAlreadyDecided: false };
  }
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
  await postLedgerTransaction(tx, posted);
  return { runAlreadyDecided: item.itemType === "PROJECT" && endedRuns !== 1 };
}

/**
 * The order's status after items were taken back, or came back because their refund failed. It is REFUNDED
 * only when nothing of it is kept: the kept half of a half refund leaves it PARTIALLY_REFUNDED.
 */
export async function restateOrder(tx: Tx, orderId: string) {
  const [items, refunded, sold] = await Promise.all([
    tx.orderItem.count({ where: { orderId } }),
    tx.orderItem.count({ where: { orderId, fulfillmentStatus: "REFUNDED" } }),
    stillSold(tx, orderId),
  ]);
  await tx.order.update({
    where: { id: orderId },
    data: {
      status:
        refunded === 0
          ? "PAID"
          : refunded === items && sold.length === 0
            ? "REFUNDED"
            : "PARTIALLY_REFUNDED",
    },
  });
}

/** An order item, or the part of it that went back, as a line of its credit note. */
export const itemLine = (item: OrderItem, sale: SaleSnapshot) => ({
  orderItemId: item.id,
  description: sale.totalMinor < item.totalMinor ? `${item.titleSnapshot} (part)` : item.titleSnapshot,
  quantity: item.quantity,
  totalMinor: sale.totalMinor,
  taxMinor: sale.taxMinor,
  taxRateBps: item.taxRateBps,
});
