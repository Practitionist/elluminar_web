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
import { isPersonalGrant } from "@/lib/enterprise/reports";
import { formatIstDateTime } from "@/lib/ist";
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

type Item = { itemType: string; courseId: string | null; projectId: string | null };
type Course = Parameters<typeof courseView>[0] & {
  courseId: string;
  grants: Array<
    Parameters<typeof courseView>[1][number] &
      Parameters<typeof isPersonalGrant>[0] & { orgLicense: { organizationId: string } | null }
  >;
};
type Run = Parameters<typeof projectResult>[0] & { projectId: string };

function itemState(
  item: Item,
  learner: { enrollmentGrants: Array<{ enrollment: Course }>; projectInstances: Run[] },
  organizationId: string,
): ProjectResult | "done" {
  if (item.itemType !== "COURSE") {
    // Newest first: an earlier run of the same project was stopped.
    const run = learner.projectInstances.find((x) => x.projectId === item.projectId);
    return run ? projectResult(run) : "not started";
  }
  const course = learner.enrollmentGrants.find((g) => g.enrollment.courseId === item.courseId);
  if (!course) return "not started";
  const { enrollment } = course;
  const view = courseView(
    enrollment,
    enrollment.grants.filter((g) => g.orgLicense?.organizationId === organizationId),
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
  const { tenant } = await requireOrgTenant(tenantSlug, ["OWNER", "ADMIN"]);

  const [cohorts, exports] = await Promise.all([
    db.programCohort.findMany({
      where: {
        organizationId: tenant.id,
        status: { in: ["OPEN", "RUNNING", "COMPLETED"] },
      },
      include: {
        program: {
          include: {
            items: {
              orderBy: { position: "asc" },
              include: {
                course: { select: { id: true, title: true } },
                project: { select: { id: true, title: true } },
              },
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
                        orgLicense: { select: { organizationId: true } },
                      },
                    },
                  },
                },
              },
            },
            projectInstances: { orderBy: { createdAt: "desc" }, select: projectResultSelect },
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

      {cohorts.map((cohort) => (
        <div key={cohort.id} className="rounded-2xl border border-border bg-card p-5">
          <div className="text-base font-extrabold">
            {cohort.program.title} — {cohort.name}
          </div>
          <div className="mt-0.5 text-xs font-semibold text-muted-foreground">
            {cohort.enrollments.length} students · ● done, ◐ in progress, ○ not started, – not completed
          </div>
          <div className="mt-4">
            {cohort.enrollments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No students enrolled yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th className="py-1 pr-4">Student</th>
                      {cohort.program.items.map((item, i) => (
                        <th
                          key={item.id}
                          className="px-2 py-1 text-center"
                          title={item.course?.title ?? item.project?.title ?? ""}
                        >
                          {i + 1}
                        </th>
                      ))}
                      <th className="px-2 py-1">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cohort.enrollments.map((pe) => (
                      <tr key={pe.id} className="border-t">
                        <td className="py-1.5 pr-4 font-medium">{shownPerson(pe.user).name}</td>
                        {cohort.program.items.map((item) => {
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
          CSV downloads (async — refresh after requesting).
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
                  <Pill tone={EXPORT_STATUS_TONE[r.status] ?? "neutral"}>
                    {EXPORT_STATUS_LABEL[r.status] ?? r.status.toLowerCase()}
                  </Pill>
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
