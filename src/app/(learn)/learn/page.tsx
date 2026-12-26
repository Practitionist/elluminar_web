import { Award, ChevronRight, ScrollText } from "lucide-react";
import Link from "next/link";

import { CalendarLinks } from "@/components/learning/calendar-links";
import { Pill } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { liveClassEvent } from "@/lib/calendar";
import { db } from "@/lib/db";
import { takeUpWaitingSeats } from "@/lib/enterprise/roster";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";

export const metadata = { title: "Dashboard" };

export default async function LearnDashboardPage() {
  const session = await requireUser("/learn");
  await takeUpWaitingSeats(session.user);
  const userId = session.user.id;

  const [
    enrollments,
    projectInstances,
    upcomingSessions,
    credentials,
  ] = await Promise.all([
    db.enrollment.findMany({
      where: { userId, ...accessGrantingEnrollmentWhere() },
      orderBy: { lastActivityAt: { sort: "desc", nulls: "last" } },
      take: 6,
      include: {
        course: { include: { organization: { select: { displayName: true } } } },
        cohort: true,
      },
    }),
    db.projectInstance.findMany({
      where: { userId, status: { notIn: ["REFUNDED", "WITHDRAWN"] } },
      orderBy: { updatedAt: "desc" },
      take: 4,
      include: { project: true },
    }),
    db.liveSession.findMany({
      where: {
        status: "SCHEDULED",
        scheduledStartAt: { gte: new Date() },
        OR: [
          { cohort: { enrollments: { some: { userId, ...accessGrantingEnrollmentWhere() } } } },
          { projectInstance: { userId } },
        ],
      },
      orderBy: { scheduledStartAt: "asc" },
      take: 3,
      include: { course: { select: { title: true } } },
    }),
    db.credential.findMany({
      where: { userId, revokedAt: null },
      orderBy: { issuedAt: "desc" },
      take: 4,
    }),
  ]);

  const firstName = session.user.name?.split(" ")[0] ?? "there";
  const nextLive = upcomingSessions[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
            Good to see you, {firstName} 👋
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Pick up where you left off — proof is built one session at a time.
          </p>
        </div>
        <div className="flex gap-2.5">
          <StatPill
            icon={<ScrollText className="size-4" />}
            value={credentials.length}
            label="Credentials"
          />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <section>
            <SectionRow title="Continue learning" href="/learn/projects" />
            {enrollments.length === 0 ? (
              <EmptyCard>
                Nothing here yet —{" "}
                <Link href="/courses" className="font-bold text-primary hover:underline">
                  find your first course
                </Link>
                .
              </EmptyCard>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {enrollments.map((e) => (
                  <Link
                    key={e.id}
                    href={`/learn/courses/${e.courseId}`}
                    className="group rounded-2xl border border-border bg-card p-4 transition-all hover:-translate-y-0.5 hover:shadow-md"
                  >
                    <div className="flex items-center gap-2">
                      <Pill tone="primary" className="px-2 py-0.5 text-[10px]">
                        Course
                      </Pill>
                      {e.completedAt ? (
                        <Pill tone="success" className="px-2 py-0.5 text-[10px]">
                          completed
                        </Pill>
                      ) : null}
                    </div>
                    <div className="mt-2 line-clamp-2 text-sm font-extrabold transition-colors group-hover:text-primary">
                      {e.course.title}
                    </div>
                    <div className="text-xs font-semibold text-muted-foreground">
                      {e.course.organization.displayName}
                      {e.cohort ? ` · ${e.cohort.name}` : ""}
                    </div>
                    <div className="mt-3 flex items-center gap-2">
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                        <span
                          className="block h-2 rounded-full bg-success"
                          style={{ width: `${Math.round(e.progressBps / 100)}%` }}
                        />
                      </span>
                      <span className="text-xs font-extrabold tabular-nums">
                        {Math.round(e.progressBps / 100)}%
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {projectInstances.length > 0 ? (
            <section>
              <SectionRow title="Your projects" href="/learn/projects" />
              <div className="grid gap-4 sm:grid-cols-2">
                {projectInstances.map((pi) => (
                  <Link
                    key={pi.id}
                    href={`/learn/projects/${pi.id}`}
                    className="group rounded-2xl border border-border bg-card p-4 transition-all hover:-translate-y-0.5 hover:shadow-md"
                  >
                    <div className="flex items-center gap-2">
                      <Pill tone="distinction" className="px-2 py-0.5 text-[10px]">
                        {pi.project.tier.toLowerCase()}
                      </Pill>
                      <Pill tone="neutral" className="px-2 py-0.5 text-[10px]">
                        {pi.status.toLowerCase().replace(/_/g, " ")}
                      </Pill>
                    </div>
                    <div className="mt-2 line-clamp-2 text-sm font-extrabold transition-colors group-hover:text-primary">
                      {pi.project.title}
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          {credentials.length > 0 ? (
            <section>
              <SectionRow title="Your credentials" href="/verify" />
              <div className="grid gap-3 sm:grid-cols-2">
                {credentials.map((c) => (
                  <Link
                    key={c.id}
                    href={`/verify/${c.verificationCode}`}
                    className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4 transition-colors hover:border-primary/40"
                  >
                    <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-success-subtle text-success-subtle-foreground">
                      <Award className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-extrabold">
                        {c.title}
                      </div>
                      <div className="truncate font-mono text-xs text-muted-foreground">
                        {c.verificationCode}
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}
        </div>

        <div className="space-y-4">
          {nextLive ? (
            <div className="rounded-2xl bg-ink p-5 text-ink-foreground">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold tracking-wider text-primary uppercase">
                  Next live
                </span>
                <Pill tone="distinction" className="px-2 py-0.5 text-[10px]">
                  ● {formatIstDate(nextLive.scheduledStartAt, { weekday: "short" })}
                </Pill>
              </div>
              <div className="mt-2 text-sm leading-snug font-extrabold">
                {nextLive.title}
              </div>
              {nextLive.course ? (
                <div className="mt-0.5 text-xs text-ink-muted">
                  {nextLive.course.title}
                </div>
              ) : null}
              <div className="mt-3 text-xs font-semibold text-ink-muted">
                {formatIstDateTime(nextLive.scheduledStartAt)}
              </div>
              {nextLive.joinUrl ? (
                <Button
                  render={<a href={nextLive.joinUrl} target="_blank" rel="noreferrer" />}
                  size="sm"
                  className="mt-3 w-full rounded-full bg-white font-bold text-ink hover:bg-white/90"
                >
                  Join session
                </Button>
              ) : null}
              {nextLive.purpose === "COHORT_CLASS" ? (
                <CalendarLinks
                  event={liveClassEvent(nextLive)}
                  downloadHref={`/api/calendar/class/${nextLive.id}`}
                  className="mt-3 text-ink-muted"
                />
              ) : null}
            </div>
          ) : (
            <div className="rounded-2xl border border-border bg-card p-5">
              <span className="text-sm font-extrabold">No live sessions</span>
              <p className="mt-1 text-xs text-muted-foreground">
                Cohort sessions show up here when scheduled.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StatPill({
  icon,
  value,
  label,
}: {
  icon: React.ReactNode;
  value: React.ReactNode;
  label: string;
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2">
      <span className="inline-flex size-8 items-center justify-center rounded-lg bg-distinction-subtle text-distinction-subtle-foreground">
        {icon}
      </span>
      <div>
        <div className="text-base leading-none font-extrabold">{value}</div>
        <div className="mt-0.5 text-[11px] font-bold text-muted-foreground">
          {label}
        </div>
      </div>
    </div>
  );
}

function SectionRow({ title, href }: { title: string; href: string }) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <h2 className="text-base font-extrabold">{title}</h2>
      <Link
        href={href}
        className="inline-flex items-center gap-0.5 text-xs font-bold text-primary hover:underline"
      >
        View all <ChevronRight className="size-3.5" />
      </Link>
    </div>
  );
}

function EmptyCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-card px-6 py-8 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}
