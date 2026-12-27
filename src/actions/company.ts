"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { COMPANY_DETAILS_TAG } from "@/lib/company";
import { COMPANY_FIELD_NAMES, companyDetailsSchema } from "@/lib/company-fields";
import { db } from "@/lib/db";
import { ActionError, adminActionClient } from "@/lib/safe-action";

const NO_SETTINGS = "The platform settings are missing. Run the seed first.";

/** Saves what the site and the invoices say about the company. */
export const saveCompanyDetails = adminActionClient
  .inputSchema(companyDetailsSchema)
  .action(async ({ parsedInput, ctx }) => {
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "platform_settings" WHERE "id" = 1 FOR UPDATE`;
      const before = await tx.platformSettings.findUnique({ where: { id: 1 } });
      if (!before) throw new ActionError(NO_SETTINGS);
      const changed = COMPANY_FIELD_NAMES.filter(
        (field) => (before[field] ?? "") !== parsedInput[field],
      );
      if (changed.length === 0) return;
      await tx.platformSettings.update({
        where: { id: 1 },
        data: Object.fromEntries(changed.map((field) => [field, parsedInput[field] || null])),
      });
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: "company.details.changed",
        entityType: "PlatformSettings",
        entityId: "1",
        // Which ones, not what they say: a name, an address and a phone number are personal data.
        changes: changed.map((field) => ({
          field,
          before: before[field] ? "set" : "empty",
          after: parsedInput[field] ? "set" : "empty",
        })),
      });
    });
    revalidateTag(COMPANY_DETAILS_TAG, { expire: 0 });
    revalidatePath("/admin/company");
    return { ok: true };
  });

/** Records that every screen was checked against the dark-pattern guidelines today and none was found. */
export const recordDarkPatternCheck = adminActionClient
  .inputSchema(z.object({ confirmed: z.literal(true) }))
  .action(async ({ ctx }) => {
    await db.$transaction(async (tx) => {
      const at = new Date();
      const { count } = await tx.platformSettings.updateMany({
        where: { id: 1 },
        data: { darkPatternCheckedAt: at },
      });
      if (count !== 1) throw new ActionError(NO_SETTINGS);
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: "company.dark_pattern_check.recorded",
        entityType: "PlatformSettings",
        entityId: "1",
        changes: [{ field: "darkPatternCheckedAt", after: at.toISOString() }],
      });
    });
    revalidateTag(COMPANY_DETAILS_TAG, { expire: 0 });
    revalidatePath("/admin/company");
    return { ok: true };
  });
