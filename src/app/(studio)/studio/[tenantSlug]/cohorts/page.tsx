import { CalendarLinks } from "@/components/learning/calendar-links";
import { Pill, type PillTone } from "@/components/shared";
import { CONTENT_TEAM_ROLES } from "@/lib/auth/roles";
import { requireStudioTenant } from "@/lib/auth/session";
import { liveClassEvent } from "@/lib/calendar";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { classJoinUrl } from "@/lib/learning/live-access";
import { classState, joinPath } from "@/lib/learning/live-class";
import { parseMeetingLink } from "@/lib/meeting-link";

import { ScheduleSessionDialog } from "./schedule-session-dialog";
import { SessionActions } from "./session-actions";

export const metadata = { title: "Cohorts & live sessions" };

const STATUS_TONE: Record<string, PillTone> = {
  DRAFT: "neutral",
  OPEN: "success",
  RUNNING: "info",
  COMPLETED: "neutral",
  CANCELLED: "destructive",
};

export default async function StudioCohortsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { tenant } = await requireStudioTenant(tenantSlug, CONTENT_TEAM_ROLES);

  const cohorts = await db.cohort.findMany({
    where: { organizationId: tenant.id },
    orderBy: { startsAt: "desc" },
    include: {
      course: { select: { id: true, product: { select: { title: true } } } },
      _count: { select: { enrollments: { where: accessGrantingEnrollmentWhere() } } },
      liveSessions: {
        orderBy: { scheduledStartAt: "asc" },
        where: { status: { in: ["SCHEDULED", "LIVE"] } },
      },
    },
  });

  const now = new Date();

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
        Cohorts & live sessions
      </h1>
      {cohorts.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
          No cohorts yet — schedule one from a course&apos;s Cohorts tab.
        </div>
      ) : (
        <div className="space-y-4">
          {cohorts.map((cohort) => (
            <div key={cohort.id} className="rounded-2xl border border-border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-base font-extrabold">
                    {cohort.course.product.title} — {cohort.name}
                  </div>
                  <p className="mt-1 text-xs font-semibold text-muted-foreground">
                    {formatIstDate(cohort.startsAt)} ·{" "}
                    {cohort._count.enrollments} enrolled
                    {cohort.capacity ? ` / ${cohort.capacity}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Pill tone={STATUS_TONE[cohort.status] ?? "neutral"}>
                    {cohort.status.toLowerCase()}
                  </Pill>
                  <ScheduleSessionDialog tenantSlug={tenantSlug} cohortId={cohort.id} />
                </div>
              </div>
              <div className="mt-4 space-y-2">
                {cohort.liveSessions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No upcoming sessions.</p>
                ) : (
                  cohort.liveSessions.map((s) => {
                    const state = classState(s, now);
                    const hasLink = s.joinUrl !== null && parseMeetingLink(s.joinUrl) !== null;
                    return (
                      <div
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2.5 text-sm"
                      >
                        <span className="min-w-0 font-semibold break-words">{s.title}</span>
                        <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
                          {formatIstDateTime(s.scheduledStartAt)}
                          {hasLink ? (
                            <a
                              href={joinPath(s.id)}
                              target="_blank"
                              rel="noreferrer"
                              className="text-foreground underline"
                            >
                              Open class
                            </a>
                          ) : null}
                          <Pill tone={state === "open" ? "success" : "neutral"}>
                            {state === "open" ? "open now" : state}
                          </Pill>
                        </span>
                        {!hasLink && state !== "ended" ? (
                          <p className="w-full text-destructive">
                            No usable meeting link: students can&apos;t join. Add one.
                          </p>
                        ) : null}
                        {s.status === "SCHEDULED" && s.scheduledEndAt > now ? (
                          <span className="flex w-full flex-wrap items-center justify-between gap-2">
                            <CalendarLinks
                              event={liveClassEvent(s, classJoinUrl(s.id))}
                              downloadHref={`/api/calendar/class/${s.id}`}
                              className="text-muted-foreground"
                            />
                            <SessionActions
                              tenantSlug={tenantSlug}
                              liveSessionId={s.id}
                              canMove={s.provider === "EXTERNAL_LINK"}
                              hasLink={hasLink}
                            />
                          </span>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
