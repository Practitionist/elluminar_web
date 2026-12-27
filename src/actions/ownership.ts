"use server";

import { z } from "zod";

import { ownedHref } from "@/lib/commerce/ownership";
import { db } from "@/lib/db";
import { authActionClient } from "@/lib/safe-action";

/**
 * What the signed-in person already has of one course or project, for its public page. Asked by the browser, so that
 * the page itself reads no session and is cached as before.
 */
export const ownedOfProduct = authActionClient
  .inputSchema(z.object({ productId: z.uuid() }))
  .action(async ({ parsedInput: { productId }, ctx }) => {
    const product = await db.product.findUnique({
      where: { id: productId },
      select: { type: true, course: { select: { cohorts: { select: { id: true } } } } },
    });
    if (!product) return [];
    const cohortIds = [null, ...(product.course?.cohorts.map((c) => c.id) ?? [])];
    const found = await Promise.all(
      cohortIds.map(async (cohortId) => ({
        cohortId,
        href: await ownedHref(db, ctx.session.user.id, { productType: product.type, productId, cohortId }),
      })),
    );
    return found.flatMap(({ cohortId, href }) => (href ? [{ cohortId, href }] : []));
  });
