import { Pill, type PillTone } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { requireOrgTenant } from "@/lib/auth/session";
import { db } from "@/lib/db";
import {
  courseView,
  projectResult,
  projectResultSelect,
  type ProjectResult,
  shownPerson,
  shownPersonSelect,
} from "@/lib/enterprise/organization-view";
import { isPersonalGrant, isReportDeleted } from "@/lib/enterprise/reports";
import { formatIstDateTime } from "@/lib/ist";
import { RETENTION } from "@/lib/retention";
import { getSignedReadUrl, isStorageConfigured } from "@/lib/storage";

import { RequestReportButtons } from "./request-report-buttons";

export const metadata = { title: "Reports" };

const ENROLLMENT_STATUS_TONE: Record<string, PillTone> = {
  ENROLLED: "neutral",
  IN_PROGRESS: "info",
  COMPLETED: "success",
  DROPPED: "destructive",
};

/** What one cell of the table says: a mark, with the words for it. */
const ITEM_MARK: Record<ProjectResult | "done", { mark: string; className: string }> = {
  done: { mark: "●", className: "text-success" },
  passed: { mark: "●", className: "text-success" },
  "in progress": { mark: "◐", className: "text-distinction" },
  "not completed": { mark: "–", className: "text-muted-foreground" },
  "not started": { mark: "○", className: "text-muted-foreground/40" },
};

const EXPORT_STATUS_LABEL: Record<string, string> = {
  QUEUED: "queued",
  RUNNING: "running",
  READY: "ready",
  FAILED: "not available, request it again",
};

const EXPORT_STATUS_TONE: Record<string, PillTone> = {
  QUEUED: "neutral",
  RUNNING: "info",
  READY: "success",
  FAILED: "destructive",
};

type Item = { productType: string; productId: string };
type Course = Parameters<typeof courseView>[0] & {
  courseId: string;
  grants: Array<
    Parameters<typeof courseView>[1][number] &
      Parameters<typeof isPersonalGrant>[0] & { license: { organizationId: string } | null }
  >;
};
type Run = Parameters<typeof projectResult>[0] & { projectId: string };

function itemState(
  item: Item,
  learner: { enrollmentGrants: Array<{ enrollment: Course }>; projectRuns: Run[] },
  organizationId: string,
): ProjectResult | "done" {
  if (item.productType !== "COURSE") {
    // Newest first: an earlier run of the same project was stopped.
    const run = learner.projectRuns.find((x) => x.projectId === item.productId);
    return run ? projectResult(run) : "not started";
  }
  const course = learner.enrollmentGrants.find((g) => g.enrollment.courseId === item.productId);
  if (!course) return "not started";
  const { enrollment } = course;
  const view = courseView(
    enrollment,
    enrollment.grants.filter((g) => g.license?.organizationId === organizationId),
  );
  if (view?.completed) return "done";
  // A course they also hold themselves shows only once complete.
  const theirs = enrollment.grants.some(isPersonalGrant);
  return view && enrollment.progressBps > 0 && !theirs ? "in progress" : "not started";
}

export default async function OrgReportsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { tenant } = await requireOrgTenant(tenantSlug, "reports.view");

  const [groups, exports] = await Promise.all([
    db.programGroup.findMany({
      where: {
        organizationId: tenant.id,
        status: { in: ["OPEN", "RUNNING", "COMPLETED"] },
      },
      include: {
        program: {
          include: {
            items: {
              orderBy: { position: "asc" },
              include: { product: { select: { title: true } } },
            },
          },
        },
        // The live view is about people learning now: a revoked seat drops out (exports keep it).
        enrollments: {
          where: { licenseSeat: { organizationId: tenant.id, status: "ACTIVATED" } },
          include: {
            user: { select: shownPersonSelect(tenant.id) },
            enrollmentGrants: {
              distinct: ["enrollmentId"],
              select: {
                enrollment: {
                  select: {
                    courseId: true,
                    completedAt: true,
                    progressBps: true,
                    lastActivityAt: true,
                    grants: {
                      select: {
                        source: true,
                        startsAt: true,
                        expiresAt: true,
                        revokedAt: true,
                        license: { select: { organizationId: true } },
                      },
                    },
                  },
                },
              },
            },
            projectRuns: { orderBy: { createdAt: "desc" }, select: projectResultSelect },
          },
        },
      },
      take: 5,
      orderBy: { createdAt: "desc" },
    }),
    db.reportExport.findMany({
      where: { organizationId: tenant.id },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ]);

  const exportLinks = await Promise.all(
    exports.map(async (r) => ({
      ...r,
      downloadUrl:
        r.fileAssetId && isStorageConfigured()
          ? await getSignedReadUrl(r.fileAssetId).catch(() => null)
          : null,
    })),
  );

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Reports
        </h1>
        <RequestReportButtons tenantSlug={tenantSlug} />
      </div>

      {groups.map((group) => (
        <div key={group.id} className="rounded-2xl border border-border bg-card p-5">
          <div className="text-base font-extrabold">
            {group.program.title} — {group.name}
          </div>
          <div className="mt-0.5 text-xs font-semibold text-muted-foreground">
            {group.enrollments.length} students · ● done, ◐ in progress, ○ not started, – not completed
          </div>
          <div className="mt-4">
            {group.enrollments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No students enrolled yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th className="py-1 pr-4">Student</th>
                      {group.program.items.map((item, i) => (
                        <th
                          key={item.id}
                          className="px-2 py-1 text-center"
                          title={item.product.title}
                        >
                          {i + 1}
                        </th>
                      ))}
                      <th className="px-2 py-1">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.enrollments.map((pe) => (
                      <tr key={pe.id} className="border-t">
                        <td className="py-1.5 pr-4 font-medium">{shownPerson(pe.user).name}</td>
                        {group.program.items.map((item) => {
                          const state = itemState(item, pe, tenant.id);
                          const { mark, className } = ITEM_MARK[state];
                          return (
                            <td key={item.id} className="px-2 py-1.5 text-center">
                              <span className={className} title={state}>
                                <span aria-hidden>{mark}</span>
                                <span className="sr-only">{state}</span>
                              </span>
                            </td>
                          );
                        })}
                        <td className="px-2 py-1.5">
                          <Pill tone={ENROLLMENT_STATUS_TONE[pe.status] ?? "neutral"}>
                            {pe.status.toLowerCase().replace("_", " ")}
                          </Pill>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ))}

      <div className="rounded-2xl border border-border bg-card p-5">
        <div className="text-base font-extrabold">Exports</div>
        <div className="mt-0.5 text-xs font-semibold text-muted-foreground">
          CSV downloads (async — refresh after requesting). A file is deleted {RETENTION.reportFiles.days} days
          after it was made; you can make the report again at any time.
        </div>
        <div className="mt-4 space-y-2 text-sm">
          {exportLinks.length === 0 ? (
            <p className="text-muted-foreground">No exports yet.</p>
          ) : (
            exportLinks.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between rounded-xl border border-border px-3 py-2"
              >
                <span>
                  {r.kind.toLowerCase()} ·{" "}
                  {formatIstDateTime(r.createdAt)}
                </span>
                <span className="flex items-center gap-2">
                  {isReportDeleted(r) ? (
                    <Pill tone="neutral">deleted, make a new one</Pill>
                  ) : (
                    <Pill tone={EXPORT_STATUS_TONE[r.status] ?? "neutral"}>
                      {EXPORT_STATUS_LABEL[r.status] ?? r.status.toLowerCase()}
                    </Pill>
                  )}
                  {r.downloadUrl && (
                    <Button
                      render={<a href={r.downloadUrl} download />}
                      size="sm"
                      variant="outline"
                      className="rounded-full"
                    >
                      Download
                    </Button>
                  )}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
