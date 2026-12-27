import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { CommerceItemType, MentorLevel } from "@/generated/prisma/enums";

/**
 * What a cart holds, compared with what an order sells. Whoever adds, removes or closes takes the cart's row
 * lock first (`lockActiveCart`), so a line changed in another tab is either seen by the checkout or refused.
 */

type Tx = Prisma.TransactionClient;

export const CART_CHANGED = "Your cart has changed. Reload the page and try again.";

type CartLine = {
  itemType: CommerceItemType;
  courseId?: string | null;
  cohortId?: string | null;
  projectId?: string | null;
  mentorLevel?: MentorLevel | null;
};

/** Names what a line sells. A cohort line can also carry its course; an order item names only the cohort. */
export const cartLineKey = (l: CartLine) =>
  `${l.itemType}:${l.projectId ?? l.cohortId ?? l.courseId}:${l.mentorLevel ?? ""}`;

/** Whether both sell the same things. A PLAN is subscribed to on its own page and is no part of a checkout. */
export function sameCartLines(a: CartLine[], b: CartLine[]): boolean {
  const keys = (lines: CartLine[]) =>
    lines.filter((l) => l.itemType !== "PLAN").map(cartLineKey).sort();
  return keys(a).join() === keys(b).join();
}

/** Holds the cart until the transaction ends. False when it is no longer active. */
export async function lockActiveCart(tx: Tx, cartId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT "id" FROM "carts" WHERE "id" = ${cartId}::uuid AND "status" = 'ACTIVE' FOR UPDATE`;
  return rows.length === 1;
}

/**
 * Takes what a paid order sold out of the buyer's active cart, and closes the cart when nothing is left. The
 * cart can be a newer one than the order was made from, or have gained a line since: those lines stay.
 */
export async function takeSoldLinesFromCart(
  tx: Tx,
  order: { id: string; userId: string; items: CartLine[] },
): Promise<void> {
  const active = await tx.cart.findFirst({
    where: { userId: order.userId, status: "ACTIVE" },
    select: { id: true },
  });
  if (!active || !(await lockActiveCart(tx, active.id))) return;
  const lines = await tx.cartItem.findMany({ where: { cartId: active.id } });
  const sold = new Set(order.items.map(cartLineKey));
  const bought = lines.filter((l) => sold.has(cartLineKey(l)));
  if (bought.length === 0) return;
  if (bought.length < lines.length) {
    await tx.cartItem.deleteMany({
      where: { cartId: active.id, id: { in: bought.map((l) => l.id) } },
    });
    return;
  }
  await tx.cart.updateMany({
    where: { id: active.id, status: "ACTIVE" },
    data: { status: "CONVERTED", convertedOrderId: order.id },
  });
}
