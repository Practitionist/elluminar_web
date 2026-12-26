"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { z } from "zod";

import { db } from "@/lib/db";
import { generateReport } from "@/lib/enterprise/reports";
import { ActionError, orgActionClient } from "@/lib/safe-action";
import { requestReportSchema } from "@/lib/validation/enterprise";

export const requestReport = orgActionClient(["OWNER", "ADMIN"])
  .inputSchema(requestReportSchema)
  .action(async ({ parsedInput, ctx }) => {
    let programCohortId: string | null = null;
    if (parsedInput.programCohortId) {
      if (!z.uuid().safeParse(parsedInput.programCohortId).success) {
        throw new ActionError("Cohort not found.");
      }
      const cohort = await db.programCohort.findFirst({
        where: { id: parsedInput.programCohortId, organizationId: ctx.tenant.id },
        select: { id: true },
      });
      if (!cohort) throw new ActionError("Cohort not found.");
      programCohortId = cohort.id;
    }

    const report = await db.reportExport.create({
      data: {
        organizationId: ctx.tenant.id,
        kind: parsedInput.kind,
        programCohortId,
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
