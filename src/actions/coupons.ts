"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { changeCouponLimits, stopCoupon } from "@/lib/commerce/coupon-changes";
import { ActionError, adminActionClient, tenantActionClient } from "@/lib/safe-action";
import { slugSchema } from "@/lib/validation/tenant";

/**
 * Staff change the platform's coupons and a studio its own. Who may make one may stop it (`coupons.create`). Whether a coupon
 * is theirs is asked in the statement that changes it.
 */

const GONE = "This coupon was stopped or changed meanwhile. Reload the page.";

const limits = z.object({
  endsAt: z.coerce.date().nullable(),
  maxRedemptions: z.number().int().positive().nullable(),
});
const change = { couponId: z.uuid(), limits, seen: limits };
const studio = { tenantSlug: slugSchema };

/** An end that is over would stop it without saying so. One that stays as it was is no change. */
function requireFutureEnd({ limits: { endsAt }, seen }: { limits: z.infer<typeof limits>; seen: z.infer<typeof limits> }) {
  if (endsAt && endsAt.getTime() !== seen.endsAt?.getTime() && endsAt <= new Date()) {
    throw new ActionError("Choose an end that is still to come. To end it now, stop it.");
  }
}

export const stopPlatformCoupon = adminActionClient
  .inputSchema(z.object({ couponId: z.uuid() }))
  .action(async ({ parsedInput: { couponId }, ctx }) => {
    const by = { organizationId: null, actorId: ctx.session.user.id, actorKind: "ADMIN" as const };
    if (!(await stopCoupon({ couponId, ...by }))) throw new ActionError(GONE);
    revalidatePath("/admin/coupons");
    return { ok: true };
  });

export const changePlatformCoupon = adminActionClient
  .inputSchema(z.object(change))
  .action(async ({ parsedInput, ctx }) => {
    requireFutureEnd(parsedInput);
    const by = { organizationId: null, actorId: ctx.session.user.id, actorKind: "ADMIN" as const };
    if (!(await changeCouponLimits({ ...parsedInput, ...by }))) throw new ActionError(GONE);
    revalidatePath("/admin/coupons");
    return { ok: true };
  });

export const stopTenantCoupon = tenantActionClient("coupons.create")
  .inputSchema(z.object({ ...studio, couponId: z.uuid() }))
  .action(async ({ parsedInput: { couponId }, ctx }) => {
    const by = { organizationId: ctx.tenant.id, actorId: ctx.session.user.id, actorKind: "USER" as const };
    if (!(await stopCoupon({ couponId, ...by }))) throw new ActionError(GONE);
    revalidatePath(`/studio/${ctx.tenant.slug}/coupons`);
    return { ok: true };
  });

export const changeTenantCoupon = tenantActionClient("coupons.create")
  .inputSchema(z.object({ ...studio, ...change }))
  .action(async ({ parsedInput: { couponId, limits, seen }, ctx }) => {
    requireFutureEnd({ limits, seen });
    const by = { organizationId: ctx.tenant.id, actorId: ctx.session.user.id, actorKind: "USER" as const };
    if (!(await changeCouponLimits({ couponId, limits, seen, ...by }))) throw new ActionError(GONE);
    revalidatePath(`/studio/${ctx.tenant.slug}/coupons`);
    return { ok: true };
  });
