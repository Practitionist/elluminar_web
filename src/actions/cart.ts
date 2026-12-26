"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getOrCreateActiveCart } from "@/lib/commerce/cart";
import { assertPurchasable } from "@/lib/commerce/pricing";
import { db } from "@/lib/db";
import { ActionError, actionClient, rateLimit } from "@/lib/safe-action";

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
    const dup = cart.items.some(
      (i) =>
        (parsedInput.courseId && i.courseId === parsedInput.courseId) ||
        (parsedInput.cohortId && i.cohortId === parsedInput.cohortId) ||
        (parsedInput.projectId && i.projectId === parsedInput.projectId) ||
        (parsedInput.planId && i.planId === parsedInput.planId),
    );
    if (dup) throw new ActionError("Already in your cart.");

    await db.cartItem.create({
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
    revalidatePath("/cart");
    return { ok: true };
  });

export const removeFromCart = actionClient
  .inputSchema(z.object({ cartItemId: z.uuid() }))
  .action(async ({ parsedInput }) => {
    const cart = await getOrCreateActiveCart();
    const item = cart.items.find((i) => i.id === parsedInput.cartItemId);
    if (!item) throw new ActionError("Item not found.");
    await db.cartItem.delete({ where: { id: item.id } });
    revalidatePath("/cart");
    return { ok: true };
  });
