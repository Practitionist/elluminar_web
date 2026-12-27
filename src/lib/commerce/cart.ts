import "server-only";

import { cookies } from "next/headers";
import { nanoid } from "nanoid";

import { getSession } from "@/lib/auth/session";
import { lockActiveCart } from "@/lib/commerce/cart-lines";
import { db } from "@/lib/db";

/**
 * Cart resolution lives here, not in `src/actions/cart.ts`: every export of a
 * "use server" file is a callable endpoint, and these are helpers.
 */

const ANON_CART_COOKIE = "lms_cart";

/** Moves anonymous-cart items into the user's cart (DB writes only — RSC-safe). */
async function mergeAnonCart(anonId: string, userCartId: string) {
  const anonCart = await db.cart.findFirst({
    where: { anonymousId: anonId, status: "ACTIVE", userId: null },
    select: { id: true },
  });
  if (!anonCart) return;
  await db.$transaction(async (tx) => {
    // The anonymous cart first: nobody waits for one while holding a buyer's. When either was closed
    // meanwhile, the items stay where they are, for the next page to merge.
    if (!(await lockActiveCart(tx, anonCart.id)) || !(await lockActiveCart(tx, userCartId))) return;
    const items = await tx.cartItem.findMany({
      where: { cartId: { in: [anonCart.id, userCartId] } },
    });
    const mine = items.filter((i) => i.cartId === userCartId);
    for (const item of items.filter((i) => i.cartId === anonCart.id)) {
      const dup = mine.some(
        (i) =>
          i.courseId === item.courseId &&
          i.cohortId === item.cohortId &&
          i.projectId === item.projectId &&
          i.planId === item.planId,
      );
      if (!dup) {
        await tx.cartItem.update({ where: { id: item.id }, data: { cartId: userCartId } });
      }
    }
    await tx.cart.update({ where: { id: anonCart.id }, data: { status: "MERGED" } });
  });
}

/**
 * Read-only cart resolution for Server Components (pages). Never writes
 * cookies — Next.js forbids cookie writes during RSC render. Returns null
 * when the visitor has no cart yet; creation happens in the actions below.
 */
export async function getActiveCart() {
  const session = await getSession();
  const jar = await cookies();
  const anonId = jar.get(ANON_CART_COOKIE)?.value;

  if (session) {
    let userCart = await db.cart.findFirst({
      where: { userId: session.user.id, status: "ACTIVE" },
      include: { items: true },
    });
    if (userCart && anonId) {
      await mergeAnonCart(anonId, userCart.id);
    } else if (!userCart && anonId) {
      // Adopt the anonymous cart on first signed-in view (DB write only).
      const anonCart = await db.cart.findFirst({
        where: { anonymousId: anonId, status: "ACTIVE", userId: null },
      });
      if (anonCart) {
        await db.cart.update({
          where: { id: anonCart.id },
          data: { userId: session.user.id },
        });
      }
    }
    userCart = await db.cart.findFirst({
      where: { userId: session.user.id, status: "ACTIVE" },
      include: { items: true },
    });
    return userCart;
  }

  if (!anonId) return null;
  return db.cart.findFirst({
    where: { anonymousId: anonId, status: "ACTIVE" },
    include: { items: true },
  });
}

/**
 * Resolves or CREATES the active cart. Sets the anonymous-cart cookie, so it
 * must only run inside Server Actions / Route Handlers — pages use
 * getActiveCart() instead.
 */
export async function getOrCreateActiveCart() {
  const existing = await getActiveCart();
  if (existing) return existing;

  const session = await getSession();
  if (session) {
    return db.cart.create({
      data: { userId: session.user.id, status: "ACTIVE" },
      include: { items: true },
    });
  }

  const jar = await cookies();
  const newAnonId = nanoid();
  jar.set(ANON_CART_COOKIE, newAnonId, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 30,
    path: "/",
  });
  return db.cart.create({
    data: { anonymousId: newAnonId, status: "ACTIVE" },
    include: { items: true },
  });
}
