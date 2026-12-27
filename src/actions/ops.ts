"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { amountInputToMinor } from "@/lib/commerce/amounts";
import { db } from "@/lib/db";
import { ActionError, adminActionClient, studioActionClient, rateLimit } from "@/lib/safe-action";
import { slugSchema } from "@/lib/validation/tenant";

export const toggleFeatureFlag = adminActionClient
  .inputSchema(z.object({ key: z.string().min(1), enabled: z.boolean() }))
  .action(async ({ parsedInput, ctx }) => {
    await db.$transaction(async (tx) => {
      // Compare-and-swap: the audit row records a change that really happened.
      const { count } = await tx.featureFlag.updateMany({
        where: { key: parsedInput.key, enabled: !parsedInput.enabled },
        data: { enabled: parsedInput.enabled, updatedById: ctx.session.user.id },
      });
      if (count !== 1) return;
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: "feature_flag.toggled",
        entityType: "FeatureFlag",
        entityId: parsedInput.key,
        changes: [
          {
            field: "enabled",
            before: String(!parsedInput.enabled),
            after: String(parsedInput.enabled),
          },
        ],
      });
    });
    revalidatePath("/admin/flags");
    return { ok: true };
  });

const couponBase = {
  code: z
    .string()
    .min(3)
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/, "Letters, numbers, - and _ only"),
  name: z.string().min(2).max(120),
  discountType: z.enum(["PERCENT", "FIXED_AMOUNT"]),
  percentOff: z.number().min(1).max(100).optional(),
  amountOffRupees: z.number().positive().optional(),
  maxRedemptions: z.number().int().positive().optional(),
  endsAt: z.coerce.date().optional().nullable(),
};

export const createPlatformCoupon = adminActionClient
  .use(rateLimit("coupon-create"))
  .inputSchema(z.object(couponBase))
  .action(async ({ parsedInput, ctx }) => {
    await createCouponRow({
      ...parsedInput,
      organizationId: null,
      createdById: ctx.session.user.id,
      actorKind: "ADMIN",
    });
    revalidatePath("/admin/coupons");
    return { ok: true };
  });

// A coupon discounts real sales, so only an approved seller may mint one.
export const createTenantCoupon = studioActionClient(["OWNER", "ADMIN"], { requireApproved: true })
  .use(rateLimit("coupon-create"))
  .inputSchema(z.object({ tenantSlug: slugSchema, ...couponBase }))
  .action(async ({ parsedInput, ctx }) => {
    await createCouponRow({
      ...parsedInput,
      organizationId: ctx.tenant.id,
      createdById: ctx.session.user.id,
      actorKind: "USER",
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/coupons`);
    return { ok: true };
  });

async function createCouponRow(input: {
  code: string;
  name: string;
  discountType: "PERCENT" | "FIXED_AMOUNT";
  percentOff?: number;
  amountOffRupees?: number;
  maxRedemptions?: number;
  endsAt?: Date | null;
  organizationId: string | null;
  createdById: string;
  actorKind: "ADMIN" | "USER";
}) {
  if (input.discountType === "PERCENT" && !input.percentOff) {
    throw new ActionError("Set a percent discount.");
  }
  if (input.discountType === "FIXED_AMOUNT" && !input.amountOffRupees) {
    throw new ActionError("Set an amount off.");
  }
  // Not Prisma's insensitive `equals`, which is an ILIKE: `_` in a code would match other codes.
  const existing = await db.$queryRaw<unknown[]>`
    SELECT 1 FROM "coupons" WHERE lower("code") = lower(${input.code})`;
  if (existing.length > 0) throw new ActionError("That code is taken.");

  await db.$transaction(async (tx) => {
    const coupon = await tx.coupon.create({
      data: {
        code: input.code.toUpperCase(),
        organizationId: input.organizationId,
        name: input.name,
        discountType: input.discountType,
        // Only the figure of the chosen type: the form can send both, and the database refuses
        // a coupon that carries both (`coupons_discount_matches_type`).
        percentBps:
          input.discountType === "PERCENT" ? Math.round((input.percentOff ?? 0) * 100) : null,
        amountMinor:
          input.discountType === "FIXED_AMOUNT"
            ? amountInputToMinor(input.amountOffRupees ?? 0)
            : null,
        currency: input.discountType === "FIXED_AMOUNT" ? "INR" : null,
        maxRedemptions: input.maxRedemptions,
        endsAt: input.endsAt,
        // An organization's coupon applies only to its own catalog (Coupon.organizationId).
        createdById: input.createdById,
      },
    });
    // Not the code or the name: either can spell out a person's name, and this row is permanent.
    await writeAudit(tx, {
      actorId: input.createdById,
      actorKind: input.actorKind,
      organizationId: input.organizationId,
      action: "coupon.created",
      entityType: "Coupon",
      entityId: coupon.id,
      changes: [
        { field: "discountType", after: coupon.discountType },
        { field: "percentBps", after: coupon.percentBps?.toString() },
        { field: "amountMinor", after: coupon.amountMinor?.toString() },
        { field: "maxRedemptions", after: coupon.maxRedemptions?.toString() },
        { field: "endsAt", after: coupon.endsAt?.toISOString() },
      ].filter((change) => change.after !== undefined),
    });
  });
}
