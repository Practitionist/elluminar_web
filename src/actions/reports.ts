"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { z } from "zod";

import { db } from "@/lib/db";
import { generateReport } from "@/lib/enterprise/reports";
import { ActionError, orgActionClient } from "@/lib/safe-action";
import { requestReportSchema } from "@/lib/validation/enterprise";

export const requestReport = orgActionClient(["ORG_OWNER", "ORG_ADMIN"])
  .inputSchema(requestReportSchema)
  .action(async ({ parsedInput, ctx }) => {
    let programGroupId: string | null = null;
    if (parsedInput.programGroupId) {
      if (!z.uuid().safeParse(parsedInput.programGroupId).success) {
        throw new ActionError("Cohort not found.");
      }
      const group = await db.programGroup.findFirst({
        where: { id: parsedInput.programGroupId, organizationId: ctx.tenant.id },
        select: { id: true },
      });
      if (!group) throw new ActionError("Cohort not found.");
      programGroupId = group.id;
    }

    const report = await db.reportExport.create({
      data: {
        organizationId: ctx.tenant.id,
        kind: parsedInput.kind,
        programGroupId,
        requestedById: ctx.session.user.id,
      },
    });

    // Generate after the response streams; the daily cron re-runs stale
    // QUEUED rows as the safety net if after() is cut short on the platform.
    after(async () => {
      await generateReport(report.id).catch((err) =>
        console.error("[report generation]", err),
      );
    });

    revalidatePath(`/org/${ctx.tenant.slug}/reports`);
    return { reportId: report.id };
  });
