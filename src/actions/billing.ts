"use server";

import { revalidatePath } from "next/cache";

import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { ActionError, adminActionClient, orgActionClient } from "@/lib/safe-action";
import {
  bankDetailsSchema,
  billingDetailsSchema,
  purchaseOrderSchema,
} from "@/lib/validation/enterprise";

/** The owner answers for what the organization is called on paper. Platform staff pass every role check. */
const ownerClient = orgActionClient(["OWNER"]);

const actorOf = (ctx: { membership: unknown; session: { user: { id: string } } }) => ({
  actorUserId: ctx.session.user.id,
  actorKind: ctx.membership ? ("USER" as const) : ("ADMIN" as const),
});

/** Names and addresses can be personal data, so the permanent log says which field changed and not to what. */
function changedFields<T extends object>(before: T, after: Partial<T>) {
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
      const { count } = await tx.orgLicense.updateMany({
        where: { id: licenseId, organizationId: ctx.tenant.id, status: { not: "CANCELLED" } },
        data: { purchaseOrderRef },
      });
      if (count !== 1) throw new ActionError("Contract not found, or cancelled.");
      await writeAudit(tx, {
        ...actorOf(ctx),
        organizationId: ctx.tenant.id,
        action: "license.purchase_order.saved",
        entityType: "OrgLicense",
        entityId: licenseId,
        changes: [{ field: "purchaseOrderRef", after: purchaseOrderRef ? "CHANGED" : "REMOVED" }],
      });
    });
    revalidatePath(`/org/${tenantSlug}/licenses`, "layout");
    revalidatePath("/admin/licenses", "layout");
    return { ok: true };
  });

/**
 * Platform admin: the account that colleges and companies pay into, printed on proformas issued from now on.
 * Every member of staff is told, because a wrong account here sends real money to someone else.
 */
export const saveBankDetails = adminActionClient
  .inputSchema(bankDetailsSchema)
  .action(async ({ parsedInput, ctx }) => {
    await db.$transaction(async (tx) => {
      const before = await tx.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
      const changes = changedFields(before, parsedInput);
      if (changes.length === 0) return;
      await tx.platformSettings.update({ where: { id: 1 }, data: parsedInput });
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: "platform.bank_details.saved",
        entityType: "PlatformSettings",
        entityId: "1",
        changes,
      });
      await notifyStaff(tx, {
        category: "BILLING",
        title: "Our bank details were changed",
        body: "New proformas ask for payment to the new account. If nobody on the team did this on purpose, correct it now. Proformas already sent still show the old account.",
        actionUrl: "/admin/company",
      });
    });
    revalidatePath("/admin/company");
    revalidatePath("/admin/licenses", "layout");
    return { ok: true };
  });
