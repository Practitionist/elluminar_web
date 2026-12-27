import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { EnrollmentGrantSource, ReportStatus } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import {
  courseView,
  projectResult,
  projectResultSelect,
  shownPerson,
  shownPersonSelect,
} from "@/lib/enterprise/organization-view";
import { formatIstDate } from "@/lib/ist";
import { keptSince } from "@/lib/retention";
import { isStorageConfigured, STORAGE_BUCKETS, uploadBufferAsAsset } from "@/lib/storage";
import { timeIsUp, type Until } from "@/lib/timed-steps";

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

/** `personalGrantWhere` for a grant already in memory. */
export const isPersonalGrant = (grant: { source: EnrollmentGrantSource; revokedAt: Date | null }) =>
  grant.revokedAt === null && personalGrantWhere.source.in.some((s) => s === grant.source);

/** Grants this organization's licences paid for, directly or through one of its programmes. */
const fundedGrantWhere = (organizationId: string) => ({ license: { organizationId } });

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
          user: { select: shownPersonSelect(report.organizationId) },
          programGroup: { include: { program: { select: { title: true } } } },
          enrollmentGrants: {
            where: { enrollment: licenceFundedWhere(report.organizationId) },
            distinct: ["enrollmentId"],
            select: {
              enrollment: {
                include: {
                  course: { select: { product: { select: { title: true } } } },
                  grants: { where: fundedGrantWhere(report.organizationId) },
                },
              },
            },
          },
          projectRuns: {
            // The newest run of each project: an earlier one was stopped.
            orderBy: { createdAt: "desc" },
            distinct: ["projectId"],
            select: {
              ...projectResultSelect,
              project: { select: { product: { select: { title: true } } } },
            },
          },
        },
      });
      csv = toCsv(
        ["Student", "Email", "Program", "Cohort", "Status", "Completed at", "Items detail"],
        enrollments.map((pe) => [
          shownPerson(pe.user).name,
          shownPerson(pe.user).email,
          pe.programGroup.program.title,
          pe.programGroup.name,
          pe.status,
          pe.completedAt ? formatIstDate(pe.completedAt) : "",
          [
            ...pe.enrollmentGrants.flatMap(({ enrollment: e }) => {
              const view = courseView(e, e.grants);
              return view
                ? [`${e.course.product.title}: ${view.completed ? "completed" : `${view.percent}%`}`]
                : [];
            }),
            ...pe.projectRuns.map((i) => `${i.project.product.title}: ${projectResult(i)}`),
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
          user: { select: shownPersonSelect(report.organizationId) },
          course: { select: { product: { select: { title: true } } } },
        },
        // Not by activity: the order would tell what the "Activity" column leaves out.
        orderBy: [{ course: { product: { title: "asc" } } }, { id: "asc" }],
      });
      csv = toCsv(
        ["Student", "Email", "Course", "Source", "Progress %", "Activity", "Status"],
        enrollments.flatMap((e) => {
          const view = courseView(e, e.grants);
          if (!view) return [];
          const { name, email } = shownPerson(e.user);
          return [
            [
              name,
              email,
              e.course.product.title,
              e.grants[0]?.source ?? "",
              view.percent,
              view.activity,
              view.completed ? "COMPLETED" : view.live ? "ACTIVE" : "ENDED",
            ],
          ];
        }),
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

/** A finished report whose file has been deleted. The page offers to make a new one. */
export const isReportDeleted = (report: {
  status: ReportStatus;
  fileAssetId: string | null;
  inlineCsv: string | null;
}) => report.status === "READY" && report.fileAssetId === null && report.inlineCsv === null;

const OLD_BATCH = 100;

/**
 * Takes the file and the text away from old reports, which hold names and addresses. The file is only marked here:
 * `clearUnfinishedUploads` runs next, deletes it from storage and tries again when storage fails. Safe to repeat.
 */
export async function deleteOldReportFiles(now = new Date(), until: Until = Infinity) {
  const old = {
    status: "READY",
    completedAt: { lt: keptSince("reportFiles", now) },
    OR: [{ fileAssetId: { not: null } }, { inlineCsv: { not: null } }],
  } satisfies Prisma.ReportExportWhereInput;
  let reportFilesDeleted = 0;
  for (;;) {
    const batch = await db.reportExport.findMany({
      where: old,
      orderBy: { completedAt: "asc" },
      take: OLD_BATCH,
      select: { id: true, fileAssetId: true },
    });
    reportFilesDeleted += await db.$transaction(async (tx) => {
      const { count } = await tx.reportExport.updateMany({
        where: { ...old, id: { in: batch.map((r) => r.id) } },
        data: { fileAssetId: null, inlineCsv: null },
      });
      await tx.mediaAsset.updateMany({
        where: { id: { in: batch.flatMap((r) => r.fileAssetId ?? []) }, reportExports: { none: {} } },
        data: { status: "DELETED" },
      });
      return count;
    });
    if (batch.length < OLD_BATCH || timeIsUp(until)) break;
  }
  // A file whose report failed after it was stored: nothing points to it. Only reports are stored here by the server.
  await db.mediaAsset.updateMany({
    where: {
      bucket: STORAGE_BUCKETS.submissions,
      uploadedById: null,
      status: "READY",
      createdAt: { lt: old.completedAt.lt },
      reportExports: { none: {} },
      submissionFiles: { none: {} },
      lessonResources: { none: {} },
      productThumbnails: { none: {} },
    },
    data: { status: "DELETED" },
  });
  return { reportFilesDeleted };
}
