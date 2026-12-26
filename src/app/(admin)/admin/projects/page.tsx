import Link from "next/link";

import {
  KickoffActions,
  KickoffLinkDialog,
  KickoffOutcomeButtons,
} from "@/components/learning/kickoff-actions";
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
import { freeCallLeft, kickoffMoveBlocker, refundHeldKickoff } from "@/lib/learning/kickoff";
import { kickoffState } from "@/lib/learning/kickoff-call";
import { ACTIVE_ASSIGNMENT_WHERE, mentorBlocker } from "@/lib/learning/mentor-assignments";
import { formatScore } from "@/lib/learning/marking";
import {
  DAY_MS,
  isBeforeCall,
  mentorMissedKickoff,
  UNFINISHED_RUN_STATUSES,
  vacancyIsOverdue,
  vacantSince,
} from "@/lib/learning/project-runs";
import { reviewPlan, runReviewSelect, stepsOutOfReviews } from "@/lib/learning/review-rounds";
import { currentVerdictWhere } from "@/lib/learning/verdict";
import { KICKOFF_OUTCOMES } from "@/lib/validation/mentor";

import { AppealDecision } from "./appeal-decision";
import { AssignMentorDialog } from "./assign-mentor-dialog";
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

const FAILED_PER_PAGE = 20;

export default async function AdminProjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ failedPage?: string | string[] }>;
}) {
  const { user: staff } = await requirePlatformAdmin();
  const asked = Number((await searchParams).failedPage);
  const failedPage = Number.isInteger(asked) && asked > 1 && asked <= 10_000 ? asked : 1;
  const now = new Date();
  const [runs, failedRows, mentors, appeals] = await Promise.all([
    db.projectInstance.findMany({
      where: { status: { in: UNFINISHED_RUN_STATUSES } },
      orderBy: { createdAt: "asc" },
      include: {
        project: {
          select: {
            title: true,
            tier: true,
            techStack: true,
            milestones: {
              orderBy: { position: "asc" },
              select: { id: true, title: true, version: true, isReviewCheckpoint: true },
            },
          },
        },
        milestoneSubmissions: {
          orderBy: { attemptNo: "desc" },
          select: { id: true, milestoneId: true, status: true },
        },
        projectReviews: { select: runReviewSelect },
        user: { select: { name: true, email: true } },
        orderItem: {
          select: {
            totalMinor: true,
            refunds: {
              select: { status: true, createdAt: true, decidedAt: true, failureClosedAt: true },
            },
          },
        },
        mentorAssignments: {
          orderBy: { assignedAt: "desc" },
          select: {
            role: true,
            unassignedAt: true,
            mentorProfileId: true,
            kickoffUrl: true,
            mentorProfile: { select: { user: { select: { name: true } } } },
          },
        },
      },
    }),
    db.projectInstance.findMany({
      // One with an open appeal is listed under "Appeals": it is decided first.
      where: {
        status: "FAILED",
        projectReviews: { none: { appeal: { is: { status: "OPEN" } } } },
      },
      orderBy: [{ completedAt: "desc" }, { id: "desc" }],
      skip: (failedPage - 1) * FAILED_PER_PAGE,
      // One more than shown, to know whether there is an older page.
      take: FAILED_PER_PAGE + 1,
      select: {
        id: true,
        completedAt: true,
        extraReviews: true,
        project: { select: { title: true } },
        user: { select: { name: true, email: true } },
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
    // Open ones to decide, and accepted ones whose new marking is still to come.
    db.verdictAppeal.findMany({
      where: {
        status: { in: ["OPEN", "ACCEPTED"] },
        projectReview: currentVerdictWhere("MENTOR_FINAL"),
      },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        status: true,
        reason: true,
        createdAt: true,
        projectReview: {
          select: {
            overallScoreBps: true,
            summary: true,
            reviewerId: true,
            projectInstanceId: true,
            reviewer: { select: { name: true } },
            projectInstance: {
              select: {
                userId: true,
                requestedMentorLevel: true,
                project: { select: { title: true } },
                user: { select: { name: true, email: true } },
              },
            },
          },
        },
      },
    }),
  ]);

  const mentorLabel = (m: (typeof mentors)[number]) =>
    `${m.user.name} · ${m.level.toLowerCase()} · ${m._count.assignments}/${m.maxActiveInstances} active · ${m.expertiseTags.slice(0, 3).join(", ")}`;
  const openAppeals = appeals.filter((a) => a.status === "OPEN");
  const beingMarkedAgain = new Map(
    appeals.flatMap((a) =>
      a.status === "ACCEPTED"
        ? [[a.projectReview.projectInstanceId, a.projectReview.reviewerId] as const]
        : [],
    ),
  );
  const failedRuns = failedRows.slice(0, FAILED_PER_PAGE);
  const rows = runs.map((run) => {
    // As `loadRunProgress`, from the one query above.
    const steps = run.project.milestones
      .filter((m) => m.version === run.stepsVersion)
      .map((m) => ({
        ...m,
        latest: run.milestoneSubmissions.find((s) => s.milestoneId === m.id) ?? null,
      }));
    const since = vacantSince(run);
    const current = run.mentorAssignments.find((a) => a.role === "PRIMARY" && !a.unassignedAt);
    return {
      run,
      since,
      current,
      hasLink: Boolean(current?.kickoffUrl),
      // With a mentor, and not over yet. Without a time it can already have its link.
      kickoffAhead: current !== undefined && kickoffState(run, now) !== "over",
      kickoffPassed: run.status !== "PENDING_KICKOFF" && !isBeforeCall(run, now),
      paid: (run.orderItem?.totalMinor ?? 0n) > 0n,
      markedAgain: beingMarkedAgain.has(run.id),
      // Work under appeal is marked as it is, so no step waits for a review.
      outOfReviews: beingMarkedAgain.has(run.id)
        ? []
        : stepsOutOfReviews(steps, reviewPlan({ ...run, steps })),
      // Longest without a mentor first, then the ones waiting for a first mentor, then the rest.
      order: since ? 0 : run.status === "PENDING_KICKOFF" ? 1 : 2,
      waitingFrom: since ?? run.createdAt,
      mentorOptions: mentors.map((m) => ({
        id: m.id,
        label: mentorLabel(m),
        blocked:
          m.id === current?.mentorProfileId
            ? "Already the mentor."
            : mentorBlocker({
                mentor: m,
                activeRuns: m._count.assignments,
                run,
                appealedReviewerId: beingMarkedAgain.get(run.id),
              }),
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
      {openAppeals.length > 0 ? (
        <section>
          <h2 className="text-base font-extrabold">Appeals to decide</h2>
          <div className="mt-3 space-y-3">
            {openAppeals.map(({ id, reason, createdAt, projectReview: review }) => (
              <div key={id} className="border-border space-y-3 rounded-xl border px-4 py-3 text-sm">
                <div>
                  <div className="font-medium">{review.projectInstance.project.title}</div>
                  <div className="text-muted-foreground text-xs">
                    {review.projectInstance.user.name} · {review.projectInstance.user.email} · sent{" "}
                    {formatIstDate(createdAt)}
                  </div>
                </div>
                <div>
                  <p className="font-semibold">What the student says</p>
                  <p className="text-muted-foreground whitespace-pre-line">{reason}</p>
                </div>
                <div>
                  <p className="font-semibold">
                    What {review.reviewer?.name ?? "the mentor"} decided: not passed
                    {review.overallScoreBps != null ? `, ${formatScore(review.overallScoreBps)}` : ""}
                  </p>
                  <p className="text-muted-foreground whitespace-pre-line">{review.summary}</p>
                </div>
                {/* The same rule `decideAppeal` applies. */}
                {review.projectInstance.userId === staff.id ? (
                  <p className="font-medium">
                    This is your own appeal, so someone else on the team has to decide.
                  </p>
                ) : (
                  <AppealDecision
                    appealId={id}
                    gaveTheMarking={review.reviewerId === staff.id}
                    mentors={mentors.map((m) => ({
                      id: m.id,
                      label: mentorLabel(m),
                      blocked: mentorBlocker({
                        mentor: m,
                        activeRuns: m._count.assignments,
                        run: review.projectInstance,
                        appealedReviewerId: review.reviewerId,
                      }),
                    }))}
                  />
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}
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
              {rows.map(({ run, since, current, hasLink, kickoffAhead, kickoffPassed, paid, markedAgain, outOfReviews, mentorOptions }) => (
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
                        {run.kickoffOutcome ? ` · ${KICKOFF_OUTCOMES[run.kickoffOutcome]}` : null}
                      </div>
                    ) : null}
                    {run.mentorKickoffAt && kickoffAhead && !hasLink ? (
                      <Pill tone="destructive">needs a meeting link</Pill>
                    ) : null}
                    {kickoffPassed && !run.kickoffOutcome ? (
                      <Pill tone="distinction">kickoff not confirmed</Pill>
                    ) : null}
                    {mentorMissedKickoff(run) ? (
                      <Pill tone="destructive">mentor owes a kickoff</Pill>
                    ) : null}
                    {markedAgain ? <Pill tone="distinction">marked again after an appeal</Pill> : null}
                    {outOfReviews.map((m) => (
                      <div key={m.id} className="text-muted-foreground mt-1 text-xs">
                        No step reviews left: {m.title}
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
                        {outOfReviews.length > 0 ? (
                          <GrantReviewRoundButton
                            projectInstanceId={run.id}
                            extraReviews={run.extraReviews}
                          />
                        ) : null}
                        <ReplaceMentorDialog
                          projectInstanceId={run.id}
                          mentors={mentorOptions}
                          vacant={since !== null}
                          kickoff={
                            !isBeforeCall(run, now) && !mentorMissedKickoff(run)
                              ? freeCallLeft(run)
                                ? "ahead"
                                : "held"
                              : !run.mentorKickoffAt || run.mentorKickoffAt > now
                                ? "ahead"
                                : "missed"
                          }
                        />
                        {kickoffMoveBlocker(
                          run,
                          {
                            isStaff: true,
                            heldByRefund: refundHeldKickoff(
                              run,
                              run.orderItem?.refunds ?? [],
                              run.projectReviews,
                            ),
                          },
                          now,
                        ) === null ? (
                          <KickoffActions
                            projectInstanceId={run.id}
                            scheduled={run.mentorKickoffAt !== null && run.mentorKickoffAt > now}
                            canCancel
                          />
                        ) : null}
                        {kickoffAhead ? (
                          <KickoffLinkDialog projectInstanceId={run.id} hasLink={hasLink} />
                        ) : null}
                        {kickoffPassed ? (
                          <details className="text-left">
                            <summary className="cursor-pointer text-sm font-semibold">
                              {run.kickoffOutcome ? "Correct the kickoff report" : "Report the kickoff"}
                            </summary>
                            <div className="mt-2">
                              <KickoffOutcomeButtons
                                projectInstanceId={run.id}
                                recorded={run.kickoffOutcome}
                              />
                            </div>
                          </details>
                        ) : null}
                        {!kickoffPassed &&
                        Boolean(run.studentMissedKickoffAt) !== Boolean(run.mentorMissedKickoffAt) ? (
                          <details className="text-left">
                            <summary className="cursor-pointer text-sm font-semibold">
                              Correct the report on the earlier kickoff
                            </summary>
                            <div className="mt-2">
                              <KickoffOutcomeButtons
                                projectInstanceId={run.id}
                                recorded={
                                  run.studentMissedKickoffAt ? "STUDENT_ABSENT" : "MENTOR_ABSENT"
                                }
                                only={run.studentMissedKickoffAt ? "MENTOR_ABSENT" : undefined}
                              />
                            </div>
                          </details>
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
      {failedRuns.length > 0 || failedPage > 1 ? (
        <section id="failed">
          <h2 className="text-base font-extrabold">Did not pass</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            The latest first. Allowing one more review opens the project again: the student fixes the
            work and the mentor marks it once more.
          </p>
          <div className="mt-3 space-y-2">
            {failedRuns.map((run) => (
              <div
                key={run.id}
                className="border-border flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm"
              >
                <div>
                  <div className="font-medium">{run.project.title}</div>
                  <div className="text-muted-foreground text-xs">
                    {run.user.name} · {run.user.email}
                    {run.completedAt ? ` · ${formatIstDate(run.completedAt)}` : ""}
                  </div>
                </div>
                <GrantReviewRoundButton
                  projectInstanceId={run.id}
                  extraReviews={run.extraReviews}
                  failed
                />
              </div>
            ))}
          </div>
          <nav
            aria-label="Pages of projects that did not pass"
            className="mt-3 flex gap-4 text-sm font-semibold"
          >
            {failedPage > 1 ? (
              <Link href={`/admin/projects?failedPage=${failedPage - 1}#failed`}>Newer</Link>
            ) : null}
            {failedRows.length > FAILED_PER_PAGE ? (
              <Link href={`/admin/projects?failedPage=${failedPage + 1}#failed`}>Older</Link>
            ) : null}
          </nav>
        </section>
      ) : null}
    </div>
  );
}

function daysLabel(ms: number) {
  const days = Math.floor(ms / DAY_MS);
  return days === 1 ? "1 day" : `${days} days`;
}
