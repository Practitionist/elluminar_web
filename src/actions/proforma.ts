"use server";

import { revalidatePath } from "next/cache";

import { writeAudit } from "@/lib/audit";
import { cancelProforma, issueProforma, mailProforma } from "@/lib/commerce/proformas";
import { db } from "@/lib/db";
import { adminActionClient } from "@/lib/safe-action";
import { issueProformaSchema, proformaIdSchema } from "@/lib/validation/enterprise";

/** Any path clears what the browser has kept; the pages themselves are never cached. */
function refresh() {
  revalidatePath("/admin/licenses", "layout");
}

/** Platform admin: issue the contract's proforma, or a new version of the open one. */
export const issueContractProforma = adminActionClient
  .inputSchema(issueProformaSchema)
  .action(async ({ parsedInput, ctx }) => {
    const proforma = await db.$transaction(async (tx) => {
      const issued = await issueProforma(tx, parsedInput);
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: issued.organizationId,
        action: "license.proforma.issued",
        entityType: "Proforma",
        entityId: issued.id,
        changes: [
          { field: "number", after: issued.number },
          { field: "licenseId", after: issued.orgLicenseId },
          { field: "totalMinor", after: issued.totalMinor.toString() },
          { field: "dueAt", after: issued.dueAt.toISOString() },
          ...(issued.replacesId ? [{ field: "replacesId", after: issued.replacesId }] : []),
        ],
      });
      return issued;
    });
    refresh();
    return { proformaId: proforma.id, number: proforma.number };
  });

/** Platform admin: withdraw the open proforma of a contract that has not started. */
export const cancelContractProforma = adminActionClient
  .inputSchema(proformaIdSchema)
  .action(async ({ parsedInput, ctx }) => {
    await db.$transaction(async (tx) => {
      const contract = await cancelProforma(tx, parsedInput.proformaId);
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: contract.organizationId,
        action: "license.proforma.cancelled",
        entityType: "Proforma",
        entityId: parsedInput.proformaId,
        changes: [{ field: "licenseId", after: contract.id }],
      });
    });
    refresh();
    return { ok: true };
  });

/** Platform admin: email the open proforma to the billing contact. */
export const sendContractProforma = adminActionClient
  .inputSchema(proformaIdSchema)
  .action(async ({ parsedInput, ctx }) => {
    await mailProforma({ ...parsedInput, kind: "document", actorUserId: ctx.session.user.id });
    refresh();
    return { ok: true };
  });

/** Platform admin: remind the billing contact of the payment. Nothing else ever does. */
export const remindAboutContractProforma = adminActionClient
  .inputSchema(proformaIdSchema)
  .action(async ({ parsedInput, ctx }) => {
    await mailProforma({ ...parsedInput, kind: "reminder", actorUserId: ctx.session.user.id });
    refresh();
    return { ok: true };
  });
