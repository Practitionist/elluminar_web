import "server-only";

import { db } from "@/lib/db";
import { isGrantLive } from "@/lib/learning/enrollment";
import { isStorageConfigured, STORAGE_BUCKETS, uploadBufferAsAsset } from "@/lib/storage";

/** Minimal CSV escaping (quotes, commas, and both line-break characters). */
export function csvEscape(value: unknown): string {
  const s = String(value ?? "");
  // Neutralize formula/DDE injection (=, +, -, @, tab/CR starters) — learner
  // names are attacker-controlled and org admins open these in Excel/Sheets.
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(neutralized)
    ? `"${neutralized.replace(/"/g, '""')}"`
    : neutralized;
}

/** A live grant the learner holds in their own right, whatever an employer also pays for. */
export const personalGrantWhere = {
  source: { in: ["PURCHASE" as const, "SUBSCRIPTION" as const, "FREE" as const] },
  revokedAt: null,
};

/** Grants this organization's licences paid for, directly or through one of its programmes. */
const fundedGrantWhere = (organizationId: string) => ({ orgLicense: { organizationId } });

/**
 * Learning this organization paid for. A programme or a licence can open a course the learner also
 * holds themselves; how they do in something they bought is not their employer's data, so reports
 * leave those rows out.
 */
export function licenceFundedWhere(organizationId: string) {
  return {
    grants: { some: fundedGrantWhere(organizationId), none: personalGrantWhere },
  };
}

function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  return [headers, ...rows].map((r) => r.map(csvEscape).join(",")).join("\n");
}

/**
 * Async report generation (COMPLETION/ENGAGEMENT now; COMPLIANCE/SKILL_GAP
 * share the engine post-pilot). CSV first — XLSX is deliberately post-MVP.
 * Idempotent: safe for the cron to re-run stale QUEUED rows.
 */
export async function generateReport(reportExportId: string) {
  // Atomic claim: QUEUED/FAILED rows are claimable immediately; a RUNNING row
  // only after 15 idle minutes (a runner died mid-generation). Losing the
  // claim means another runner has it — don't generate twice.
  const claimed = await db.reportExport.updateMany({
    where: {
      id: reportExportId,
      OR: [
        { status: { in: ["QUEUED", "FAILED"] } },
        { status: "RUNNING", updatedAt: { lt: new Date(Date.now() - 15 * 60_000) } },
      ],
    },
    data: { status: "RUNNING" },
  });
  const report = await db.reportExport.findUnique({ where: { id: reportExportId } });
  if (!report || claimed.count === 0) return report;

  try {
    let csv: string;
    if (report.kind === "COMPLETION" || report.kind === "COMPLIANCE") {
      const enrollments = await db.programEnrollment.findMany({
        where: {
          organizationId: report.organizationId,
          licenseSeat: { organizationId: report.organizationId },
        },
        include: {
          user: { select: { name: true, email: true } },
          programCohort: { include: { program: { select: { title: true } } } },
          enrollmentGrants: {
            where: { enrollment: licenceFundedWhere(report.organizationId) },
            distinct: ["enrollmentId"],
            include: { enrollment: { include: { course: { select: { title: true } } } } },
          },
          projectInstances: {
            include: { project: { select: { title: true } } },
          },
        },
      });
      csv = toCsv(
        ["Learner", "Email", "Program", "Cohort", "Status", "Completed at", "Items detail"],
        enrollments.map((pe) => [
          pe.user.name,
          pe.user.email,
          pe.programCohort.program.title,
          pe.programCohort.name,
          pe.status,
          pe.completedAt?.toISOString() ?? "",
          [
            ...pe.enrollmentGrants.map(
              ({ enrollment: e }) =>
                `${e.course.title}: ${e.completedAt ? "completed" : `${Math.round(e.progressBps / 100)}%`}`,
            ),
            ...pe.projectInstances.map(
              (i) => `${i.project.title}: ${i.status.toLowerCase()}`,
            ),
          ].join(" | "),
        ]),
      );
    } else {
      // ENGAGEMENT / SKILL_GAP (v1: activity roll; skill-gap aggregates post-pilot)
      const enrollments = await db.enrollment.findMany({
        where: licenceFundedWhere(report.organizationId),
        include: {
          // Only the organization's own grants: how else a learner has the course is not its business.
          grants: {
            where: fundedGrantWhere(report.organizationId),
            orderBy: { createdAt: "desc" },
          },
          user: { select: { name: true, email: true } },
          course: { select: { title: true } },
        },
        orderBy: { lastActivityAt: { sort: "desc", nulls: "last" } },
      });
      csv = toCsv(
        ["Learner", "Email", "Course", "Source", "Progress %", "Last activity", "Status"],
        enrollments.map((e) => [
          e.user.name,
          e.user.email,
          e.course.title,
          e.grants[0]?.source ?? "",
          Math.round(e.progressBps / 100),
          e.lastActivityAt?.toISOString() ?? "",
          e.completedAt
            ? "COMPLETED"
            : e.grants.some((g) => isGrantLive(g))
              ? "ACTIVE"
              : "ENDED",
        ]),
      );
    }

    let fileAssetId: string | null = null;
    if (isStorageConfigured()) {
      const asset = await uploadBufferAsAsset({
        organizationId: report.organizationId,
        bucket: STORAGE_BUCKETS.submissions,
        filename: `${report.kind.toLowerCase()}-${reportExportId.slice(-6)}.csv`,
        mime: "text/csv",
        buffer: Buffer.from(csv, "utf-8"),
        kind: "DOCUMENT",
      });
      fileAssetId = asset.id;
    }

    return db.reportExport.update({
      where: { id: reportExportId },
      data: {
        status: "READY",
        fileAssetId,
        completedAt: new Date(),
        rowCount: csv.split("\n").length - 1,
        // Inline payload keeps reports usable before Supabase Storage is configured.
        inlineCsv: fileAssetId ? null : csv.slice(0, 200_000),
      },
    });
  } catch (err) {
    await db.reportExport.update({
      where: { id: reportExportId },
      data: {
        status: "FAILED",
        error: err instanceof Error ? err.message : String(err),
      },
    });
    throw err;
  }
}
