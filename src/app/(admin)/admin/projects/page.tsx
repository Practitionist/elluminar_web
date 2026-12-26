import { Pill, type PillTone } from "@/components/shared";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { ACTIVE_ASSIGNMENT_WHERE, mentorBlocker } from "@/lib/learning/mentor-assignments";
import {
  DAY_MS,
  isBeforeKickoff,
  UNFINISHED_RUN_STATUSES,
  vacancyIsOverdue,
  vacantSince,
} from "@/lib/learning/project-runs";
import { grantedReviewRounds, reviewRounds } from "@/lib/learning/review-rounds";

import { AssignMentorDialog } from "./assign-mentor-dialog";
import { KickoffActions } from "./kickoff-actions";
import {
  GrantReviewRoundButton,
  MarkUnavailableDialog,
  ReplaceMentorDialog,
  WithdrawButton,
} from "./run-mentor-actions";

export const metadata = { title: "Projects & mentors" };

const STATUS_TONE: Record<string, PillTone> = {
  PENDING_KICKOFF: "neutral",
  IN_PROGRESS: "info",
  IN_REVIEW: "info",
  CHANGES_REQUESTED: "distinction",
  DEFENSE_PENDING: "distinction",
};

const HEAD = "text-xs font-bold uppercase text-muted-foreground";

export default async function AdminProjectsPage() {
  await requirePlatformAdmin();
  const now = new Date();
  const [runs, mentors] = await Promise.all([
    db.projectInstance.findMany({
      where: { status: { in: UNFINISHED_RUN_STATUSES } },
      orderBy: { createdAt: "asc" },
      include: {
        project: {
          select: {
            title: true,
            tier: true,
            techStack: true,
            milestones: { orderBy: { position: "asc" }, select: { id: true, title: true } },
          },
        },
        milestoneSubmissions: {
          select: { id: true, milestoneId: true, attemptNo: true, status: true },
        },
        user: { select: { name: true, email: true } },
        orderItem: { select: { totalMinor: true } },
        mentorAssignments: {
          orderBy: { assignedAt: "desc" },
          select: {
            role: true,
            unassignedAt: true,
            mentorProfileId: true,
            mentorProfile: { select: { user: { select: { name: true } } } },
          },
        },
      },
    }),
    db.mentorProfile.findMany({
      where: { status: "ACTIVE" },
      include: {
        user: { select: { name: true } },
        _count: { select: { assignments: { where: ACTIVE_ASSIGNMENT_WHERE } } },
      },
      orderBy: { level: "desc" },
    }),
  ]);

  const granted = await grantedReviewRounds(
    db,
    runs.flatMap((run) => run.milestoneSubmissions.map((s) => s.id)),
  );
  const rows = runs.map((run) => {
    const since = vacantSince(run);
    const current = run.mentorAssignments.find((a) => a.role === "PRIMARY" && !a.unassignedAt);
    return {
      run,
      since,
      current,
      paid: (run.orderItem?.totalMinor ?? 0n) > 0n,
      exhausted: run.project.milestones.filter(
        (m) =>
          reviewRounds(
            run.milestoneSubmissions.filter((s) => s.milestoneId === m.id),
            granted,
          ).exhausted,
      ),
      // Longest without a mentor first, then the ones waiting for a first mentor, then the rest.
      order: since ? 0 : run.status === "PENDING_KICKOFF" ? 1 : 2,
      waitingFrom: since ?? run.createdAt,
      mentorOptions: mentors.map((m) => ({
        id: m.id,
        label: `${m.user.name} · ${m.level.toLowerCase()} · ${m._count.assignments}/${m.maxActiveInstances} active · ${m.expertiseTags.slice(0, 3).join(", ")}`,
        blocked:
          m.id === current?.mentorProfileId
            ? "Already the mentor."
            : mentorBlocker({ mentor: m, activeRuns: m._count.assignments, run }),
      })),
    };
  });
  rows.sort((a, b) => a.order - b.order || a.waitingFrom.getTime() - b.waitingFrom.getTime());
  const vacancies = rows.filter((r) => r.since).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Projects &amp; mentors
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {vacancies > 0
            ? `In progress without a mentor: ${vacancies}. They are listed first.`
            : "Every project in progress has a mentor."}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No projects waiting or in progress.</p>
      ) : (
        <div className="border-border overflow-x-auto rounded-2xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className={HEAD}>Project</TableHead>
                <TableHead className={HEAD}>Student</TableHead>
                <TableHead className={HEAD}>Status</TableHead>
                <TableHead className={HEAD}>Mentor</TableHead>
                <TableHead className={HEAD}>Requested level</TableHead>
                <TableHead className={HEAD}>Waiting</TableHead>
                <TableHead className={`text-right ${HEAD}`}>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ run, since, current, paid, exhausted, mentorOptions }) => (
                <TableRow key={run.id} className="border-border border-t">
                  <TableCell>
                    <div className="font-medium">{run.project.title}</div>
                    <div className="flex gap-1">
                      <Pill tone="distinction">{run.project.tier.toLowerCase()}</Pill>
                      {run.project.techStack.slice(0, 3).map((t) => (
                        <Pill key={t} tone="neutral">
                          {t}
                        </Pill>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div>{run.user.name}</div>
                    <div className="text-muted-foreground text-xs">{run.user.email}</div>
                  </TableCell>
                  <TableCell>
                    <Pill tone={STATUS_TONE[run.status] ?? "neutral"}>
                      {run.status.toLowerCase().replace(/_/g, " ")}
                    </Pill>
                    {run.status !== "PENDING_KICKOFF" ? (
                      <div className="text-muted-foreground mt-1 text-xs">
                        {run.mentorKickoffAt
                          ? `Kickoff ${formatIstDateTime(run.mentorKickoffAt)}`
                          : "Kickoff not scheduled"}
                      </div>
                    ) : null}
                    {exhausted.map((m) => (
                      <div key={m.id} className="text-muted-foreground mt-1 text-xs">
                        No attempts left: {m.title}
                      </div>
                    ))}
                  </TableCell>
                  <TableCell>
                    {current ? (
                      current.mentorProfile.user.name
                    ) : since ? (
                      <Pill tone="destructive">needs a mentor</Pill>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>
                    {run.requestedMentorLevel ? (
                      <Pill tone="info">{run.requestedMentorLevel.toLowerCase()}</Pill>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-sm">
                    {since ? (
                      <>
                        <div className="text-foreground font-medium">
                          {daysLabel(now.getTime() - since.getTime())} without a mentor
                        </div>
                        {vacancyIsOverdue(since, now) ? (
                          <div className="text-xs">
                            {paid ? "Refund option open" : "Can be withdrawn"}
                          </div>
                        ) : null}
                      </>
                    ) : run.status === "PENDING_KICKOFF" ? (
                      `since ${formatIstDate(run.createdAt)}`
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {run.status === "PENDING_KICKOFF" ? (
                      <AssignMentorDialog projectInstanceId={run.id} mentors={mentorOptions} />
                    ) : (
                      <div className="flex flex-wrap justify-end gap-2">
                        {exhausted.map((m) => (
                          <GrantReviewRoundButton
                            key={m.id}
                            projectInstanceId={run.id}
                            milestoneId={m.id}
                            milestoneTitle={m.title}
                          />
                        ))}
                        <ReplaceMentorDialog
                          projectInstanceId={run.id}
                          mentors={mentorOptions}
                          vacant={since !== null}
                          kickoff={
                            !isBeforeKickoff(run, now)
                              ? "held"
                              : !run.mentorKickoffAt || run.mentorKickoffAt > now
                                ? "ahead"
                                : "missed"
                          }
                        />
                        {!run.mentorKickoffAt || run.mentorKickoffAt > now ? (
                          <KickoffActions
                            projectInstanceId={run.id}
                            scheduled={run.mentorKickoffAt !== null}
                          />
                        ) : null}
                        {current ? <MarkUnavailableDialog projectInstanceId={run.id} /> : null}
                        {!paid && vacancyIsOverdue(since, now) ? (
                          <WithdrawButton projectInstanceId={run.id} />
                        ) : null}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function daysLabel(ms: number) {
  const days = Math.floor(ms / DAY_MS);
  return days === 1 ? "1 day" : `${days} days`;
}
