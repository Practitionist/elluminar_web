"use server";

import { revalidatePath } from "next/cache";

import { env } from "@/env";
import { writeAudit } from "@/lib/audit";
import { accountEnding, bankHoldUntil } from "@/lib/commerce/billing-details";
import { db } from "@/lib/db";
import { formatIstDateTime } from "@/lib/ist";
import { sanitizeName } from "@/lib/names";
import { emailStaff, notifyStaff } from "@/lib/observability/staff-notice";
import { ActionError, adminActionClient, tenantActionClient } from "@/lib/safe-action";
import {
  bankDetailsSchema,
  billingDetailsSchema,
  purchaseOrderSchema,
} from "@/lib/validation/enterprise";

/** The owner answers for what the organization is called on paper. Platform staff pass every role check. */
const ownerClient = tenantActionClient("billing.edit");

const actorOf = (ctx: { membership: unknown; session: { user: { id: string } } }) => ({
  actorId: ctx.session.user.id,
  actorKind: ctx.membership ? ("USER" as const) : ("ADMIN" as const),
});

/** Names and addresses can be personal data, so the permanent log says which field changed and not to what. */
function changedFields<T extends object>(
  before: T,
  after: Partial<T>,
): Array<{ field: string; before?: string | null; after?: string | null }> {
  return (Object.keys(after) as Array<keyof T & string>)
    .filter((field) => (before[field] ?? null) !== (after[field] ?? null))
    .map((field) => ({ field, after: "CHANGED" }));
}

/** How the organization is named and addressed on documents issued from now on. Issued ones never change. */
export const saveBillingDetails = ownerClient
  .inputSchema(billingDetailsSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { tenantSlug, ...details } = parsedInput;
    await db.$transaction(async (tx) => {
      const before = await tx.organization.findUniqueOrThrow({ where: { id: ctx.tenant.id } });
      const changes = changedFields(before, details);
      if (changes.length === 0) return;
      await tx.organization.update({ where: { id: ctx.tenant.id }, data: details });
      await writeAudit(tx, {
        ...actorOf(ctx),
        organizationId: ctx.tenant.id,
        action: "tenant.billing_details.saved",
        entityType: "Organization",
        entityId: ctx.tenant.id,
        changes,
      });
    });
    revalidatePath(`/org/${tenantSlug}`, "layout");
    revalidatePath("/admin/licenses", "layout");
    return { ok: true };
  });

/** The buyer's own purchase-order number of one contract, for documents issued from now on. */
export const savePurchaseOrder = ownerClient
  .inputSchema(purchaseOrderSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { tenantSlug, licenseId, purchaseOrderRef } = parsedInput;
    await db.$transaction(async (tx) => {
      const { count } = await tx.license.updateMany({
        where: {
          id: licenseId,
          organizationId: ctx.tenant.id,
          basis: "PAID",
          status: { not: "CANCELLED" },
        },
        data: { purchaseOrderRef },
      });
      if (count !== 1) throw new ActionError("Contract not found, or cancelled.");
      await writeAudit(tx, {
        ...actorOf(ctx),
        organizationId: ctx.tenant.id,
        action: "license.purchase_order.saved",
        entityType: "License",
        entityId: licenseId,
        changes: [{ field: "purchaseOrderRef", after: purchaseOrderRef ? "CHANGED" : "REMOVED" }],
      });
    });
    revalidatePath(`/org/${tenantSlug}/licenses`, "layout");
    revalidatePath("/admin/licenses", "layout");
    return { ok: true };
  });

/**
 * Platform admin: the account that colleges and companies pay into, printed on proformas issued from now on. A wrong
 * account here sends real money to someone else, so every member of staff is told in the app and by email, and no
 * proforma goes out for a day (`bankHoldUntil`).
 */
export const saveBankDetails = adminActionClient
  .inputSchema(bankDetailsSchema)
  .action(async ({ parsedInput, ctx }) => {
    const bankChangedAt = new Date();
    const change = await db.$transaction(async (tx) => {
      const before = await tx.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
      const changes = changedFields(before, parsedInput);
      if (changes.length === 0) return null;
      const { count } = await tx.platformSettings.updateMany({
        where: { id: 1, bankChangedAt: before.bankChangedAt },
        data: { ...parsedInput, bankChangedAt },
      });
      if (count !== 1)
        throw new ActionError("The bank details changed meanwhile. Reload and retry.");
      // The last four digits tell people which account it was and is, and nobody can pay into them.
      const from = accountEnding(before.bankAccountNumber);
      const to = accountEnding(parsedInput.bankAccountNumber);
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: "platform.bank_details.saved",
        entityType: "PlatformSettings",
        entityId: "1",
        changes: [...changes, { field: "bankAccountEnding", before: from, after: to }],
      });
      const body = `The account for contract payments was ${from ? `ending in ${from} and is now` : "not set and is now"} ending in ${to}. No proforma can be issued or emailed until ${formatIstDateTime(bankHoldUntil({ bankChangedAt }, bankChangedAt)!)}. If nobody on the team did this on purpose, correct it now and change the password of the account that did it.`;
      await notifyStaff(tx, {
        category: "BILLING",
        title: "Our bank details were changed",
        body,
        actionUrl: "/admin/company",
      });
      return body;
    });
    const { notReached } = change
      ? await emailStaff({
          subject: "Our bank details were changed",
          text: `${change}\n\nChanged by: ${sanitizeName(ctx.session.user.name, "a member of staff")}\nLook at it: ${env.NEXT_PUBLIC_APP_URL}/admin/company`,
          action: { label: "Look at the bank details", url: `${env.NEXT_PUBLIC_APP_URL}/admin/company` },
          key: `bank-details/${bankChangedAt.toISOString()}`,
        })
      : { notReached: 0 };
    revalidatePath("/admin/company");
    revalidatePath("/admin/licenses", "layout");
    return { ok: true, notReached };
  });
