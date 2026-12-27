"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { amountInputToMinor } from "@/lib/commerce/amounts";
import { db } from "@/lib/db";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, payoutRecipe } from "@/lib/commerce/ledger-recipes";
import { payoutPositions, SELLER_PAYOUT_WAIT_DAYS } from "@/lib/commerce/payout-eligibility";
import { formatMoney } from "@/lib/money";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { ActionError, adminActionClient, studioActionClient, rateLimit } from "@/lib/safe-action";
import { slugSchema } from "@/lib/validation/tenant";

/** Manual payout recording (bank/UPI executed outside; RazorpayX automation is issue #14). */
export const recordPayout = adminActionClient
  .inputSchema(
    z.object({
      ledgerAccountId: z.uuid(),
      amountRupees: z.number().positive(),
      /** The bank or UPI reference; it is what makes recording the same transfer twice impossible. */
      reference: z.string().trim().min(4, "Enter the bank or UPI reference.").max(120).toUpperCase(),
      /**
       * The transfer has left the bank. A sale can be disputed between the transfer and its recording, and
       * refusing to record it then would let the same money be paid again.
       */
      alreadySent: z.boolean().default(false),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    // Only earnings accounts are paid out.
    const account = await db.ledgerAccount.findFirst({
      where: {
        id: parsedInput.ledgerAccountId,
        kind: "EARNINGS_PAYABLE",
        ownerKind: { in: ["ORGANIZATION", "MENTOR"] },
      },
    });
    if (!account) throw new ActionError("Account not found.");
    const owner =
      account.ownerKind === "ORGANIZATION" && account.organizationId
        ? { owner: "ORGANIZATION" as const, organizationId: account.organizationId, kind: "EARNINGS_PAYABLE" as const }
        : account.ownerKind === "MENTOR" && account.mentorProfileId
          ? { owner: "MENTOR" as const, mentorProfileId: account.mentorProfileId, kind: "EARNINGS_PAYABLE" as const }
          : null;
    if (!owner) throw new ActionError("Account not found.");
    const amountMinor = amountInputToMinor(parsedInput.amountRupees);

    await db.$transaction(async (tx) => {
      // The account row lock serialises payouts from one account; the balance is
      // then summed from its entries, less the sales that must still wait, inside the transaction that spends it.
      await tx.$queryRaw`SELECT "id" FROM "ledger_accounts" WHERE "id" = ${account.id}::uuid FOR UPDATE`;
      const position = (await payoutPositions(tx, [account.id], new Date())).get(account.id)!;
      if (amountMinor > position.alreadySentMaxMinor) {
        throw new ActionError("Amount exceeds the account balance.");
      }
      const early = amountMinor > position.eligibleMinor;
      if (early && !parsedInput.alreadySent) {
        throw new ActionError(
          `Only ${formatMoney(position.eligibleMinor, account.currency)} can be paid now. The rest is from sales under ${SELLER_PAYOUT_WAIT_DAYS} days old, disputed, being refunded or given back. If the money has already left the bank, tick "already sent" and record it.`,
        );
      }

      const payout = await tx.payout
        .create({
          data: {
            accountId: account.id,
            amountMinor,
            currency: account.currency,
            status: "PAID",
            method: "MANUAL",
            providerRef: parsedInput.reference,
            initiatedById: ctx.session.user.id,
            approvedById: ctx.session.user.id,
            processedAt: new Date(),
          },
        })
        .catch((err) => {
          if (isUniqueViolationOn(err, "accountId", "providerRef")) {
            throw new ActionError("A payout with this reference is already recorded for this account.");
          }
          throw err;
        });
      await postLedgerTransaction(tx, {
        kind: "PAYOUT",
        idempotencyKey: ledgerKeys.payout(payout.id),
        currency: account.currency,
        lines: payoutRecipe({ account: owner, amountMinor }),
        payoutId: payout.id,
        createdById: ctx.session.user.id,
        memo: "Manual payout",
      });
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: "payout.recorded",
        entityType: "Payout",
        entityId: payout.id,
        organizationId: account.organizationId ?? undefined,
        changes: [
          { field: "amountMinor", after: amountMinor.toString() },
          ...(early
            ? [
                { field: "alreadySent", after: "true" },
                { field: "eligibleMinor", after: position.eligibleMinor.toString() },
                { field: "balanceMinor", before: position.balanceMinor.toString() },
              ]
            : []),
        ],
      });
    });

    revalidatePath("/admin/payouts");
    return { ok: true };
  });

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
        actorUserId: ctx.session.user.id,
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
      actorUserId: input.createdById,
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
