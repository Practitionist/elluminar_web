"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getActiveCart, getOrCreateActiveCart } from "@/lib/commerce/cart";
import { CART_CHANGED, lockActiveCart } from "@/lib/commerce/cart-lines";
import { cartSummary } from "@/lib/commerce/cart-summary";
import { lowestPricesOfDiscounted } from "@/lib/commerce/lowest-prices";
import { assertPurchasable, resolveCartPricing } from "@/lib/commerce/pricing";
import { db } from "@/lib/db";
import { ActionError, actionClient, authActionClient, rateLimit } from "@/lib/safe-action";
import { couponCodeSchema } from "@/lib/validation/coupon";

const addToCartSchema = z.object({
  itemType: z.enum(["COURSE", "COHORT_SEAT", "PROJECT", "PLAN"]),
  courseId: z.uuid().optional(),
  cohortId: z.uuid().optional(),
  projectId: z.uuid().optional(),
  planId: z.uuid().optional(),
  mentorLevel: z.enum(["ASSOCIATE", "SENIOR", "PRINCIPAL"]).optional(),
});

export const addToCart = actionClient
  .use(rateLimit("cart-add"))
  .inputSchema(addToCartSchema)
  .action(async ({ parsedInput }) => {
    const targetId =
      parsedInput.courseId ??
      parsedInput.cohortId ??
      parsedInput.projectId ??
      parsedInput.planId;
    if (!targetId) throw new ActionError("Nothing to add.");

    // Only what the catalogue actually sells: an id for a draft, a private
    // programme item or a suspended seller's course must not reach checkout.
    const blocked = await assertPurchasable(parsedInput);
    if (blocked) throw new ActionError(blocked);

    const cart = await getOrCreateActiveCart();
    await db.$transaction(async (tx) => {
      // A checkout in another tab may be closing this cart.
      if (!(await lockActiveCart(tx, cart.id))) throw new ActionError(CART_CHANGED);
      const items = await tx.cartItem.findMany({ where: { cartId: cart.id } });
      const dup = items.some(
        (i) =>
          (parsedInput.courseId && i.courseId === parsedInput.courseId) ||
          (parsedInput.cohortId && i.cohortId === parsedInput.cohortId) ||
          (parsedInput.projectId && i.projectId === parsedInput.projectId) ||
          (parsedInput.planId && i.planId === parsedInput.planId),
      );
      if (dup) throw new ActionError("Already in your cart.");

      await tx.cartItem.create({
        data: {
          cartId: cart.id,
          itemType: parsedInput.itemType,
          courseId: parsedInput.courseId,
          cohortId: parsedInput.cohortId,
          projectId: parsedInput.projectId,
          planId: parsedInput.planId,
          mentorLevel: parsedInput.mentorLevel ?? null,
        },
      });
    });
    revalidatePath("/cart");
    return { ok: true };
  });

export const removeFromCart = actionClient
  .inputSchema(z.object({ cartItemId: z.uuid() }))
  .action(async ({ parsedInput }) => {
    const cart = await getOrCreateActiveCart();
    await db.$transaction(async (tx) => {
      if (!(await lockActiveCart(tx, cart.id))) throw new ActionError(CART_CHANGED);
      const { count } = await tx.cartItem.deleteMany({
        where: { id: parsedInput.cartItemId, cartId: cart.id },
      });
      if (count !== 1) throw new ActionError("Item not found.");
    });
    revalidatePath("/cart");
    return { ok: true };
  });

/**
 * What the cart would cost with a coupon. It reserves nothing: checkout prices the cart again with the
 * same function and counts the coupon's uses under its lock.
 */
export const previewCoupon = authActionClient
  .use(rateLimit("coupon-preview"))
  .inputSchema(z.object({ couponCode: couponCodeSchema }))
  .action(async ({ parsedInput, ctx }) => {
    const cart = await getActiveCart();
    if (!cart) throw new ActionError("Your cart is empty.");
    const pricing = await resolveCartPricing(cart.id, {
      userId: ctx.session.user.id,
      couponCode: parsedInput.couponCode,
    });
    if (pricing.couponRefusal) throw new ActionError(pricing.couponRefusal);
    const [blocked] = pricing.unavailable;
    if (blocked) throw new ActionError(`${blocked.title}: ${blocked.reason}`);
    return cartSummary(pricing, await lowestPricesOfDiscounted(pricing.lines));
  });
