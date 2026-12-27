import { CalendarLinks } from "@/components/learning/calendar-links";
import { Pill } from "@/components/shared";
import { requireStudioTenant } from "@/lib/auth/session";
import { liveClassEvent } from "@/lib/calendar";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { newestNo, peopleWhoDidNotAgree } from "@/lib/learning/class-recording";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { classJoinUrl } from "@/lib/learning/live-access";
import { classState, joinOpensAt, joinPath } from "@/lib/learning/live-class";
import { isRecordingShown, recordingKeptUntil, recordingsOn } from "@/lib/learning/recording-rules";
import { parseMeetingLink } from "@/lib/meeting-link";
import { cohortLabel } from "@/lib/ui/cohort-status";

import { RecordClassButton, RecordingPanel } from "./recording-panel";
import { ScheduleSessionDialog } from "./schedule-session-dialog";
import { SessionActions } from "./session-actions";

export const metadata = { title: "Cohorts & live sessions" };

export default async function StudioCohortsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { tenant } = await requireStudioTenant(tenantSlug, "students.teach");

  const cohorts = await db.cohort.findMany({
    where: { organizationId: tenant.id },
    orderBy: { startsAt: "desc" },
    include: {
      course: { select: { id: true, product: { select: { title: true } } } },
      _count: { select: { enrollments: { where: accessGrantingEnrollmentWhere() } } },
      liveSessions: {
        orderBy: { scheduledStartAt: "asc" },
        where: { status: { in: ["SCHEDULED", "LIVE"] } },
        include: {
          uploads: { select: { id: true, status: true, failure: true } },
          consentRecords: {
            where: { purpose: "SESSION_RECORDING", decision: { not: "GRANTED" } },
            select: { recordedAt: true },
          },
        },
      },
    },
  });

  const now = new Date();
  const recordings = await recordingsOn();
  // Classes that were recorded and may still have a recording, with the people who did not agree.
  const recorded = new Map(
    recordings
      ? await Promise.all(
          cohorts
            .flatMap((cohort) => cohort.liveSessions.map((s) => ({ ...s, cohort })))
            .filter((s) => s.isRecorded && s.scheduledEndAt <= now && recordingKeptUntil(s) > now)
            .map(async (s) => [s.id, await peopleWhoDidNotAgree(s.id)] as const),
        )
      : [],
  );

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
                  {cohort.cancelReason ? (
                    <p className="mt-1 text-sm break-words">Cancelled: {cohort.cancelReason}</p>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <Pill tone={cohortLabel(cohort, now).tone}>{cohortLabel(cohort, now).label}</Pill>
                  {cohort.status === "CANCELLED" ? null : (
                    <ScheduleSessionDialog tenantSlug={tenantSlug} cohortId={cohort.id} />
                  )}
                </div>
              </div>
              <div className="mt-4 space-y-2">
                {cohort.liveSessions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No upcoming sessions.</p>
                ) : (
                  cohort.liveSessions.map((s) => {
                    const state = classState(s, now);
                    const hasLink = s.joinUrl !== null && parseMeetingLink(s.joinUrl) !== null;
                    const times = { ...s, cohort };
                    const notAgreed = recorded.get(s.id);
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
                            {recordings && now < joinOpensAt(s.scheduledStartAt) ? (
                              <RecordClassButton
                                tenantSlug={tenantSlug}
                                liveSessionId={s.id}
                                recorded={s.isRecorded}
                              />
                            ) : null}
                            <SessionActions
                              tenantSlug={tenantSlug}
                              liveSessionId={s.id}
                              canMove={s.provider === "EXTERNAL_LINK"}
                              hasLink={hasLink}
                            />
                          </span>
                        ) : null}
                        {notAgreed ? (
                          <RecordingPanel
                            tenantSlug={tenantSlug}
                            liveSessionId={s.id}
                            hasRecording={s.recordingVideoAssetId !== null}
                            isShown={isRecordingShown(times, s.consentRecords, now)}
                            keptUntil={formatIstDate(recordingKeptUntil(times))}
                            notAgreed={notAgreed}
                            seenNo={newestNo(s.consentRecords)?.toISOString() ?? null}
                            upload={s.uploads[0] ?? null}
                          />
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
