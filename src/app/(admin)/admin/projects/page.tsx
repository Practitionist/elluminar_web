import Link from "next/link";

import {
  KickoffActions,
  KickoffLinkDialog,
  KickoffOutcomeButtons,
} from "@/components/learning/kickoff-actions";
import {
  AllowDefenseButton,
  DefenseReportButtons,
  PlanDefenseDialog,
} from "@/components/learning/defense-actions";
import { Pill, type PillTone } from "@/components/shared";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { isBlocked } from "@/lib/auth/closed-account";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { REACHABLE } from "@/lib/notices/choices";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime, istDay, istDayStart, istInputValue } from "@/lib/ist";
import { daysText } from "@/lib/learning/due-date-reminders";
import {
  CHANGE_MENTOR_AFTER_DAYS,
  countOwedReviews,
  countRunsWithWorkLeft,
  loadOwedReviews,
  loadRunsWithWorkLeft,
  mentorShouldChange,
  REVIEW_DUE_DAYS,
  reviewDaysLate,
} from "@/lib/learning/due-dates";
import { currentCall } from "@/lib/learning/calls";
import { type DefensePlan, defensePlan, defenseSelect, defenseUsedUp } from "@/lib/learning/defense";
import { heldByRefund, reportBlocker } from "@/lib/learning/defense-call";
import { freeCallLeft, kickoffMoveBlocker, refundHeldKickoff } from "@/lib/learning/kickoff";
import { kickoffState } from "@/lib/learning/kickoff-call";
import { ACTIVE_ASSIGNMENT_WHERE, mentorBlocker } from "@/lib/learning/mentor-assignments";
import { formatScore, reviewedWorkText } from "@/lib/learning/marking";
import {
  DAY_MS,
  isBeforeCall,
  isStartedRun,
  mentorMissedKickoff,
  UNFINISHED_RUN_STATUSES,
  vacancyIsOverdue,
  vacantSince,
} from "@/lib/learning/project-runs";
import {
  readyForFinalMarking,
  reviewedWorkSelect,
  reviewPlan,
  runReviewSelect,
  stepsOutOfReviews,
} from "@/lib/learning/review-rounds";
import { currentVerdictWhere } from "@/lib/learning/verdict";
import { DEFENSE_OUTCOMES, KICKOFF_OUTCOMES, type KickoffOutcome } from "@/lib/validation/mentor";

import { AddTimeForm } from "./add-time-form";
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

const LATE_ROW =
  "border-border flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm";
const HEAD = "text-xs font-bold uppercase text-muted-foreground";

const FAILED_PER_PAGE = 20;
/** How many late reviews, and how many late projects, are listed at the top. */
const LATE_SHOWN = 20;

export default async function AdminProjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ failedPage?: string | string[] }>;
}) {
  const { user: staff } = await requirePlatformAdmin();
  const asked = Number((await searchParams).failedPage);
  const failedPage = Number.isInteger(asked) && asked > 1 && asked <= 10_000 ? asked : 1;
  const now = new Date();
  const beforeToday = { due: { lt: istDayStart(istDay(now)) } };
  const [runs, failedRows, mentors, appeals, lateReviews, lateProjects, reviewsLate, projectsLate] = await Promise.all([
    db.projectRun.findMany({
      where: { status: { in: UNFINISHED_RUN_STATUSES } },
      orderBy: { createdAt: "asc" },
      include: {
        project: {
          select: { product: { select: { title: true } }, tier: true, techStack: true, defenseRequired: true },
        },
        liveSessions: defenseSelect.liveSessions,
        projectVersion: {
          select: {
            includedReviews: true,
            steps: {
              orderBy: { position: "asc" },
              select: { id: true, title: true, isReviewCheckpoint: true },
            },
          },
        },
        stepSubmissions: {
          orderBy: { attemptNo: "desc" },
          select: { id: true, projectStepId: true, status: true },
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
            mentorProfile: { select: { user: { select: { name: true, banned: true, banExpires: true } } } },
          },
        },
      },
    }),
    db.projectRun.findMany({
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
        project: { select: { product: { select: { title: true } } } },
        user: { select: { name: true, email: true } },
      },
    }),
    db.mentorProfile.findMany({
      where: { status: "ACTIVE", user: REACHABLE },
      include: {
        user: { select: { name: true, banned: true, banExpires: true } },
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
            reviewedWork: { select: reviewedWorkSelect },
            projectRunId: true,
            reviewer: { select: { name: true } },
            projectRun: {
              select: {
                userId: true,
                requestedMentorLevel: true,
                project: { select: { product: { select: { title: true } } } },
                user: { select: { name: true, email: true } },
              },
            },
          },
        },
      },
    }),
    loadOwedReviews(now, beforeToday, LATE_SHOWN),
    loadRunsWithWorkLeft(now, beforeToday, LATE_SHOWN),
    countOwedReviews(now, beforeToday),
    countRunsWithWorkLeft(now, beforeToday),
  ]);

  const mentorLabel = (m: (typeof mentors)[number]) =>
    `${m.user.name} · ${m.level.toLowerCase()} · ${m._count.assignments}/${m.maxActiveRuns} active · ${m.expertiseTags.slice(0, 3).join(", ")}`;
  const openAppeals = appeals.filter((a) => a.status === "OPEN");
  const beingMarkedAgain = new Map(
    appeals.flatMap((a) =>
      a.status === "ACCEPTED"
        ? [[a.projectReview.projectRunId, a.projectReview.reviewerId] as const]
        : [],
    ),
  );
  const failedRuns = failedRows.slice(0, FAILED_PER_PAGE);
  const rows = runs.map((run) => {
    // As `loadRunProgress`, from the one query above.
    const { includedReviews } = run.projectVersion;
    const steps = run.projectVersion.steps.map((m) => ({
      ...m,
      latest: run.stepSubmissions.find((s) => s.projectStepId === m.id) ?? null,
    }));
    const since = vacantSince(run);
    const current = run.mentorAssignments.find((a) => a.role === "PRIMARY" && !a.unassignedAt);
    const mentorBlocked = current !== undefined && isBlocked(current.mentorProfile.user, now);
    return {
      run,
      since,
      current,
      mentorBlocked,
      defense: defensePlan(run),
      ready: readyForFinalMarking(steps),
      hasLink: Boolean(current?.kickoffUrl),
      // With a mentor, and not over yet. Without a time it can already have its link.
      kickoffAhead: current !== undefined && kickoffState(run, now) !== "over",
      kickoffPassed: run.status !== "PENDING_KICKOFF" && !isBeforeCall(run, now),
      kickoffChoice:
        !isBeforeCall(run, now) && !mentorMissedKickoff(run)
          ? freeCallLeft(run)
            ? ("ahead" as const)
            : ("held" as const)
          : !run.mentorKickoffAt || run.mentorKickoffAt > now
            ? ("ahead" as const)
            : ("missed" as const),
      paid: (run.orderItem?.totalMinor ?? 0n) > 0n,
      markedAgain: beingMarkedAgain.has(run.id),
      // Work under appeal is marked as it is, so no step waits for a review.
      outOfReviews: beingMarkedAgain.has(run.id)
        ? []
        : stepsOutOfReviews(steps, reviewPlan({ ...run, includedReviews, steps })),
      // Longest without a mentor first, then the ones waiting for a first mentor, then the rest. A blocked mentor is none.
      order: since || (mentorBlocked && isStartedRun(run.status)) ? 0 : run.status === "PENDING_KICKOFF" ? 1 : 2,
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
  const vacancies = rows.filter((r) => r.order === 0).length;
  const rowOf = new Map(rows.map((row) => [row.run.id, row]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Projects &amp; mentors
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {vacancies > 0
            ? `In progress without a mentor who can work: ${vacancies}. They are listed first.`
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
                  <div className="font-medium">{review.projectRun.project.product.title}</div>
                  <div className="text-muted-foreground text-xs">
                    {review.projectRun.user.name} · {review.projectRun.user.email} · sent{" "}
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
                  {review.reviewedWork.length > 0 ? (
                    <p className="text-muted-foreground mt-1 text-xs">
                      {reviewedWorkText(review.reviewedWork)}
                    </p>
                  ) : null}
                </div>
                {/* The same rule `decideAppeal` applies. */}
                {review.projectRun.userId === staff.id ? (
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
                        run: review.projectRun,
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
      {lateReviews.length > 0 ? (
        <section>
          <h2 className="text-base font-extrabold">Late reviews: {reviewsLate}</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Not given within {REVIEW_DUE_DAYS} days, the longest wait first. From day{" "}
            {CHANGE_MENTOR_AFTER_DAYS} on, change the mentor.
          </p>
          <div className="mt-3 space-y-2">
            {lateReviews.map((late) => {
              const row = rowOf.get(late.projectRunId);
              return (
                <div key={late.projectRunId} className={LATE_ROW}>
                  <div>
                    <div className="font-medium">{late.title}</div>
                    <div className="text-muted-foreground text-xs">
                      {late.what} by {late.mentor.name} for {late.student.name} · was due{" "}
                      {formatIstDate(late.dueAt)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone="destructive">{daysText(reviewDaysLate(late.dueAt, now))} late</Pill>
                    {mentorShouldChange(late.dueAt, now) ? (
                      <Pill tone="destructive">change the mentor</Pill>
                    ) : null}
                    {row ? (
                      <ReplaceMentorDialog
                        projectRunId={late.projectRunId}
                        mentors={row.mentorOptions}
                        vacant={false}
                        kickoff={row.kickoffChoice}
                      />
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
          <MoreBelow count={reviewsLate - lateReviews.length} />
        </section>
      ) : null}
      {lateProjects.length > 0 ? (
        <section>
          <h2 className="text-base font-extrabold">
            Projects past their due date: {projectsLate}
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">
            The student still has work to hand in. The mentor may mark it as it is, or you can add time.
          </p>
          <div className="mt-3 space-y-2">
            {lateProjects.map((late) => {
              const row = rowOf.get(late.id);
              return (
                <div key={late.id} className={LATE_ROW}>
                  <div>
                    <div className="font-medium">{late.project.product.title}</div>
                    <div className="text-muted-foreground text-xs">
                      {late.user.name} · mentor {row?.current?.mentorProfile.user.name ?? "—"} · was due{" "}
                      {formatIstDate(late.dueAt)} ·{" "}
                      {late.extensionUsed ? "extension used" : "extension not used"}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone="destructive">
                      {daysText(istDay(now) - istDay(late.dueAt))} late
                    </Pill>
                    <AddTimeForm
                      key={late.dueAt.getTime()}
                      projectRunId={late.id}
                      dueAt={late.dueAt}
                    />
                    {row ? (
                      <ReplaceMentorDialog
                        projectRunId={late.id}
                        mentors={row.mentorOptions}
                        vacant={false}
                        kickoff={row.kickoffChoice}
                      />
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
          <MoreBelow count={projectsLate - lateProjects.length} />
        </section>
      ) : null}
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No projects waiting or in progress.</p>
      ) : (
        <div className="border-border overflow-x-auto rounded-2xl border">
          {/* Everything wraps, so that the mentor and the buttons are in view on a laptop. */}
          <Table className="min-w-[60rem] [&_td]:align-top [&_td]:whitespace-normal [&_td_span]:whitespace-normal [&_th]:whitespace-normal">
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
              {rows.map(({ run, since, current, mentorBlocked, defense, ready, hasLink, kickoffAhead, kickoffPassed, kickoffChoice, paid, markedAgain, outOfReviews, mentorOptions }) => (
                <TableRow key={run.id} className="border-border border-t">
                  <TableCell>
                    <div className="font-medium">{run.project.product.title}</div>
                    <div className="flex flex-wrap gap-1">
                      <Pill tone="distinction">{run.project.tier.toLowerCase()}</Pill>
                      {run.project.techStack.slice(0, 3).map((t) => (
                        <Pill key={t} tone="neutral">
                          {t}
                        </Pill>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="min-w-32">{run.user.name}</div>
                    <div className="text-muted-foreground text-xs wrap-anywhere">{run.user.email}</div>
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
                        {run.dueAt ? ` · due ${formatIstDate(run.dueAt)}` : null}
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
                    {isStartedRun(run.status) && defense.needed ? <DefenseStanding defense={defense} ready={ready} now={now} /> : null}
                    {markedAgain ? <Pill tone="distinction">marked again after an appeal</Pill> : null}
                    {outOfReviews.map((m) => (
                      <div key={m.id} className="text-muted-foreground mt-1 text-xs">
                        No step reviews left: {m.title}
                      </div>
                    ))}
                  </TableCell>
                  <TableCell>
                    {current ? (
                      <>
                        {current.mentorProfile.user.name}
                        {mentorBlocked ? <Pill tone="destructive">blocked: needs another mentor</Pill> : null}
                      </>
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
                      <AssignMentorDialog projectRunId={run.id} mentors={mentorOptions} />
                    ) : (
                      <div className="flex flex-wrap justify-end gap-2">
                        {outOfReviews.length > 0 ? (
                          <GrantReviewRoundButton
                            projectRunId={run.id}
                            extraReviews={run.extraReviews}
                          />
                        ) : null}
                        <ReplaceMentorDialog
                          projectRunId={run.id}
                          mentors={mentorOptions}
                          vacant={since !== null}
                          kickoff={kickoffChoice}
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
                            projectRunId={run.id}
                            scheduled={run.mentorKickoffAt !== null && run.mentorKickoffAt > now}
                            cancelAt={run.mentorKickoffAt}
                          />
                        ) : null}
                        {run.dueAt && kickoffPassed && !since ? (
                          <details className="text-left">
                            <summary className="cursor-pointer text-sm font-semibold">
                              Give the student more time
                            </summary>
                            <div className="mt-2">
                              <AddTimeForm
                                key={run.dueAt.getTime()}
                                projectRunId={run.id}
                                dueAt={run.dueAt}
                              />
                            </div>
                          </details>
                        ) : null}
                        {kickoffAhead ? (
                          <KickoffLinkDialog projectRunId={run.id} hasLink={hasLink} />
                        ) : null}
                        {kickoffPassed ? (
                          <details className="text-left">
                            <summary className="cursor-pointer text-sm font-semibold">
                              {run.kickoffOutcome ? "Correct the kickoff report" : "Report the kickoff"}
                            </summary>
                            <div className="mt-2">
                              <KickoffOutcomeButtons
                                projectRunId={run.id}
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
                                projectRunId={run.id}
                                recorded={
                                  run.studentMissedKickoffAt ? "STUDENT_ABSENT" : "MENTOR_ABSENT"
                                }
                                only={run.studentMissedKickoffAt ? "MENTOR_ABSENT" : undefined}
                              />
                            </div>
                          </details>
                        ) : null}
                        {current && isStartedRun(run.status) && defense.needed ? (
                          <DefenseActions run={run} defense={defense} ready={ready} now={now} />
                        ) : null}
                        {current ? <MarkUnavailableDialog projectRunId={run.id} /> : null}
                        {!paid && vacancyIsOverdue(since, now) ? (
                          <WithdrawButton projectRunId={run.id} />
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
                  <div className="font-medium">{run.project.product.title}</div>
                  <div className="text-muted-foreground text-xs">
                    {run.user.name} · {run.user.email}
                    {run.completedAt ? ` · ${formatIstDate(run.completedAt)}` : ""}
                  </div>
                </div>
                <GrantReviewRoundButton
                  projectRunId={run.id}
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

const daysLabel = (ms: number) => daysText(Math.floor(ms / DAY_MS));

function MoreBelow({ count }: { count: number }) {
  return count > 0 ? (
    <p className="text-muted-foreground mt-2 text-sm">
      {count} more. They move up here as these are settled.
    </p>
  ) : null;
}

/** Where the live defense stands, for the status column. */
function DefenseStanding({ defense, ready, now }: { defense: DefensePlan; ready: boolean; now: Date }) {
  const { planned } = defense;
  if (planned) {
    return planned.scheduledStartAt > now ? (
      <div className="text-muted-foreground mt-1 text-xs">
        Live defense {formatIstDateTime(planned.scheduledStartAt)}
      </div>
    ) : (
      <Pill tone="distinction">live defense not decided</Pill>
    );
  }
  if (defense.undecided) return <Pill tone="distinction">live defense not decided</Pill>;
  if (defense.passed) return <div className="text-muted-foreground mt-1 text-xs">Live defense passed</div>;
  if (!ready) return null;
  return defense.left ? (
    <Pill tone="distinction">live defense not planned</Pill>
  ) : (
    <Pill tone="destructive">no live defense left</Pill>
  );
}

/** What staff can do about it. The same rules as in `src/actions/defense.ts`. */
function DefenseActions({
  run,
  defense,
  ready,
  now,
}: {
  run: { id: string; extraDefenses: number; orderItem: Parameters<typeof heldByRefund>[0]["orderItem"] };
  defense: DefensePlan;
  ready: boolean;
  now: Date;
}) {
  const { planned } = defense;
  const reported = currentCall(defense.calls.filter((call) => call !== planned));
  // The coming one, or else the last one as long as nothing was decided about it.
  const call =
    planned && planned.scheduledStartAt <= now ? planned : reported?.projectReviews.length === 0 ? reported : null;
  return (
    <>
      {(planned ? planned.scheduledStartAt > now || heldByRefund(run, planned) : defense.left && ready && !defense.undecided) ? (
        <PlanDefenseDialog
          projectRunId={run.id}
          plannedAt={planned ? istInputValue(planned.scheduledStartAt) : null}
        />
      ) : null}
      {call && reportBlocker(call, "MENTOR_ABSENT", now) === null ? (
        <details className="text-left">
          <summary className="cursor-pointer text-sm font-semibold">
            {call.outcome ? "Correct the live defense report" : "Report the live defense"}
          </summary>
          <div className="mt-2">
            <DefenseReportButtons
              projectRunId={run.id}
              callId={call.id}
              outcomes={(Object.keys(DEFENSE_OUTCOMES) as KickoffOutcome[]).filter((o) => o !== call.outcome)}
            />
          </div>
        </details>
      ) : null}
      {defenseUsedUp(defense) ? (
        <AllowDefenseButton projectRunId={run.id} extraDefenses={run.extraDefenses} />
      ) : null}
    </>
  );
}
