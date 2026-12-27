import Link from "next/link";
import { notFound } from "next/navigation";

import { ProjectChatCard } from "@/components/chat/chat-page";
import {
  KickoffActions,
  KickoffLinkDialog,
  KickoffOutcomeButtons,
} from "@/components/learning/kickoff-actions";
import { KickoffCall } from "@/components/learning/kickoff-call";
import {
  DefenseReportButtons,
  PlanDefenseDialog,
  RecordDefenseForm,
} from "@/components/learning/defense-actions";
import { DefenseCall } from "@/components/learning/defense-call";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime, istInputValue } from "@/lib/ist";
import { appealBeingMarked } from "@/lib/learning/appeals";
import { defensePlan, defenseSelect } from "@/lib/learning/defense";
import { reportBlocker } from "@/lib/learning/defense-call";
import { kickoffMoveBlocker } from "@/lib/learning/kickoff";
import { KICKOFF_WAIT_MINUTES, kickoffState } from "@/lib/learning/kickoff-call";
import { isStartedRun, WORKING_MENTOR_STATUSES, workNotOpenReason } from "@/lib/learning/project-runs";
import { GUIDE_CRITERIA } from "@/lib/learning/project-versions";
import { reviewedWorkText } from "@/lib/learning/marking";
import {
  isStepDone,
  loadRunProgress,
  readyForFinalMarking,
  reviewedWorkSelect,
  stepsToMark,
} from "@/lib/learning/review-rounds";
import { KICKOFF_OUTCOMES } from "@/lib/validation/mentor";
import { getSignedReadUrl, isStorageConfigured } from "@/lib/storage";
import { parseUuidParam } from "@/lib/route-params";

import { MarkingGuide } from "@/components/shared/marking-guide";

import { FinalizeForm, ReviewForm } from "./review-forms";

export const metadata = { title: "Review project" };

export default async function MentorRunPage({
  params,
}: {
  params: Promise<{ instanceId: string }>;
}) {
  const { instanceId: rawRunId } = await params;
  const runId = parseUuidParam(rawRunId);
  const session = await requireUser(`/mentor/instances/${runId}`);

  const assignment = await db.mentorAssignment.findFirst({
    where: {
      projectRunId: runId,
      unassignedAt: null,
      // Same predicate as `requireMentorOfRun` — a suspended mentor keeps
      // the assignment row but must lose the learner's work and email.
      mentorProfile: { userId: session.user.id, status: { in: WORKING_MENTOR_STATUSES } },
    },
  });
  if (!assignment) notFound();

  const run = await db.projectRun.findUnique({
    where: { id: runId },
    include: {
      user: { select: { name: true, email: true } },
      mentorAssignments: { select: { role: true, unassignedAt: true } },
      project: { include: { product: true } },
      projectVersion: { include: { rubric: { include: GUIDE_CRITERIA } } },
      liveSessions: defenseSelect.liveSessions,
      stepSubmissions: {
        orderBy: { submittedAt: "desc" },
        include: { files: { include: { mediaAsset: { select: { filename: true } } } } },
      },
      projectReviews: {
        orderBy: { createdAt: "desc" },
        include: { reviewedWork: { select: reviewedWorkSelect } },
      },
    },
  });
  if (!run) notFound();

  const pendingReviews = run.projectReviews.filter(
    (r) => r.status === "PENDING" || r.status === "IN_PROGRESS",
  );
  const { steps, plan } = await loadRunProgress(db, run);
  const stepById = new Map(steps.map((m) => [m.id, m]));
  const submissionById = new Map(run.stepSubmissions.map((s) => [s.id, s]));
  // Work that came in between the two reads is not on the page, so it is not counted as seen.
  const shownSubmissionIds = steps.flatMap((s) =>
    s.latest && submissionById.has(s.latest.id) ? [s.latest.id] : [],
  );
  // The newest one counts. While a project is marked again after an appeal, nothing of the first marking is shown.
  const marking = run.projectReviews.find((r) => r.kind === "MENTOR_FINAL" && r.status === "COMPLETED");
  const finalized = ["PASSED", "FAILED", "REFUNDED", "WITHDRAWN"].includes(run.status);

  const now = new Date();
  const notOpen = workNotOpenReason(run, now);
  const kickoff = kickoffState(run, now);
  const hasLink = Boolean(assignment.kickoffUrl);
  // The same rules `recordKickoffOutcome` applies.
  const canReport =
    assignment.role === "PRIMARY" &&
    !run.kickoffOutcome &&
    run.mentorKickoffAt !== null &&
    run.mentorKickoffAt <= now &&
    assignment.assignedAt <= run.mentorKickoffAt;
  const criteria = run.projectVersion.rubric.criteria.map((c) => ({
    id: c.id,
    name: c.name,
    weightBps: c.weightBps,
    levels: c.levels.map((l) => ({ id: l.id, label: l.label, scoreBps: l.scoreBps })),
  }));
  const defense = defensePlan(run);
  const ready = readyForFinalMarking(steps);
  // The same rules `planDefense`, `reportDefense` and `recordDefense` apply.
  const toRecord = defense.undecided ?? defense.planned;
  const canRecord =
    toRecord?.mentorAssignmentId === assignment.id && reportBlocker(toRecord, "HELD", now) === null
      ? toRecord
      : null;
  const canPlan =
    assignment.role === "PRIMARY" &&
    !notOpen &&
    !defense.undecided &&
    (defense.planned ? defense.planned.scheduledStartAt > now : defense.left && ready);
  const appeal = await appealBeingMarked(db, run.id);
  const unfinished = steps.filter((s) => !isStepDone(s));
  const stepsLeft = stepsToMark(steps).filter((s) => !isStepDone(s)).map((s) => s.title);
  const selfChecksLeft = unfinished.map((s) => s.title).filter((title) => !stepsLeft.includes(title));

  const storageReady = isStorageConfigured();
  // Signed URLs must be resolved before render — JSX callbacks can't await.
  // Bounded by the number of steps, so never an unbounded fan-out.
  const fileLinks = new Map(
    await Promise.all(
      steps.map(async (step) => {
        const sub = step.latest ? submissionById.get(step.latest.id) : null;
        const links = sub
          ? await Promise.all(
              sub.files.map(async (f) => ({
                id: f.id,
                filename: f.mediaAsset.filename,
                url: storageReady
                  ? await getSignedReadUrl(f.mediaAssetId).catch(() => null)
                  : null,
              })),
            )
          : [];
        return [step.latest?.id, links] as const;
      }),
    ),
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <div>
        <Link href="/mentor" className="text-sm text-muted-foreground hover:text-foreground">
          ← Mentor workspace
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{run.project.product.title}</h1>
          <Badge>{run.project.tier.toLowerCase()}</Badge>
          <Badge variant="outline">{run.status.toLowerCase().replace(/_/g, " ")}</Badge>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Student: {run.user.name} · {run.user.email}
          {run.dueAt
            ? ` · due ${formatIstDate(run.dueAt)}`
            : ""}
          {run.mentorKickoffAt
            ? ` · kickoff ${formatIstDateTime(run.mentorKickoffAt)}`
            : ""}
        </p>
      </div>

      {isStartedRun(run.status) ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">The kickoff</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <KickoffCall run={run} hasLink={hasLink} now={now} viewer="mentor" />
            <div className="flex flex-wrap gap-2">
              {kickoff !== "over" ? (
                <KickoffLinkDialog projectRunId={run.id} hasLink={hasLink} />
              ) : null}
              {/* The same rule `rescheduleKickoff` applies. */}
              {kickoffMoveBlocker(run, { isStaff: false }, now) === null ? (
                <KickoffActions
                  projectRunId={run.id}
                  scheduled={run.mentorKickoffAt !== null && run.mentorKickoffAt > now}
                />
              ) : null}
            </div>
            {canReport ? (
              <div className="space-y-2">
                <p className="font-medium">What happened?</p>
                <p className="text-muted-foreground">
                  Wait {KICKOFF_WAIT_MINUTES} minutes before you report that the student did not come: they
                  get one free new call. If you did not come, the project waits, and a student who paid can
                  ask for a full refund, until a new kickoff has been held. No report changes your fees.
                </p>
                <KickoffOutcomeButtons projectRunId={run.id} recorded={null} />
              </div>
            ) : null}
            {run.kickoffOutcome ? (
              <p>On record: {KICKOFF_OUTCOMES[run.kickoffOutcome].toLowerCase()}.</p>
            ) : null}
            {kickoff !== "over" ? (
              <div>
                <p className="font-medium">Agenda</p>
                <ol className="text-muted-foreground mt-1 list-decimal space-y-1 pl-5">
                  <li>Goal: agree in one sentence what the finished project does.</li>
                  <li>
                    Steps: go through {steps.map((s) => s.title).join(", ") || "the steps"}. You review{" "}
                    {steps.filter((s) => s.isReviewCheckpoint).map((s) => s.title).join(", ") || "none"};
                    the student checks the rest.
                  </li>
                  <li>
                    Reviews: there are {plan.allowed} in all, and the last one is always the final
                    marking. Agree when each is worth using.
                  </li>
                  <li>
                    Dates: {run.dueAt ? `the project is due ${formatIstDate(run.dueAt)}` : "the due date is not set yet"}.
                    Agree when each step is handed in.
                  </li>
                </ol>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {isStartedRun(run.status) && defense.needed ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">The live defense</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              A call in which the student explains the work. A PASS of the project needs a passed defense. Each one you hold
              pays its fee, whichever way it goes. Don&apos;t record the call: write down the reason instead.
            </p>
            <DefenseCall
              run={run}
              defense={defense}
              ready={ready}
              planBy={run.finalMarkingDueAt}
              now={now}
              viewer="mentor"
            />
            {canPlan ? (
              <PlanDefenseDialog
                projectRunId={run.id}
                plannedAt={defense.planned ? istInputValue(defense.planned.scheduledStartAt) : null}
              />
            ) : null}
            {canRecord ? <RecordDefenseForm projectRunId={run.id} callId={canRecord.id} /> : null}
            {canRecord && canRecord === defense.planned ? (
              <div className="space-y-2">
                <p className="text-muted-foreground">
                  Did it not take place? Wait {KICKOFF_WAIT_MINUTES} minutes from the start before you report it. A student
                  who missed it gets one free new call.
                </p>
                {reportBlocker(canRecord, "STUDENT_ABSENT", now) === null ? (
                  <DefenseReportButtons
                    projectRunId={run.id}
                    callId={canRecord.id}
                    outcomes={["STUDENT_ABSENT", "MENTOR_ABSENT"]}
                  />
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <ProjectChatCard projectRunId={run.id} userId={session.user.id} />

      {pendingReviews.map((review) => {
        const submission = review.stepSubmissionId
          ? submissionById.get(review.stepSubmissionId)
          : null;
        const projectStep = submission ? stepById.get(submission.projectStepId) : null;
        if (!submission || !projectStep) return null;
        return (
          <Card key={review.id} className="border-primary/50">
            <CardHeader>
              <CardTitle className="text-base">
                Awaiting review: {projectStep.title}{" "}
                <span className="font-normal text-muted-foreground">
                  (review {plan.used} of {plan.allowed})
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {review.dueAt ? (
                <p className="text-sm">Please review it by {formatIstDate(review.dueAt)}.</p>
              ) : null}
              <SubmittedWork submission={submission} files={fileLinks.get(submission.id) ?? []} />
              {!plan.canReview(projectStep.id) ? (
                <p className="text-sm">
                  This is the last review of this step. If you request changes, the student fixes the
                  work and hands it in again, and you judge it in the final marking.
                </p>
              ) : null}
              {notOpen ? (
                <p className="text-sm text-muted-foreground">{notOpen}</p>
              ) : (
                <ReviewForm
                  projectReviewId={review.id}
                  criteria={criteria}
                />
              )}
            </CardContent>
          </Card>
        );
      })}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Steps</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="text-muted-foreground">
            Mentor reviews used: {plan.used} of {plan.allowed}. The last one is always the final
            marking. You are not asked to review the steps the student checks alone.
          </p>
          {steps.map((step, i) => {
            const work =
              step.latest?.status === "SUBMITTED" ? submissionById.get(step.latest.id) : null;
            return (
              <div key={step.id} className="space-y-2 rounded-md border px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {i + 1}. {step.title}
                  </span>
                  <span className="flex gap-2">
                    <Badge variant="secondary">
                      {step.isReviewCheckpoint ? "you review" : "student checks"}
                    </Badge>
                    <Badge variant="outline">
                      {!step.latest
                        ? "not started"
                        : step.latest.status === "SUBMITTED"
                          ? step.isReviewCheckpoint
                            ? "for the final marking"
                            : "done"
                          : step.latest.status.toLowerCase().replace(/_/g, " ")}
                    </Badge>
                  </span>
                </div>
                {work ? (
                  <SubmittedWork submission={work} files={fileLinks.get(work.id) ?? []} />
                ) : null}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Marking guide</CardTitle>
        </CardHeader>
        <CardContent>
          <MarkingGuide criteria={run.projectVersion.rubric.criteria} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Submission history</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {finalized && marking && marking.reviewedWork.length > 0 ? (
            <p className="text-muted-foreground">
              Final marking of {formatIstDate(marking.completedAt!)}. {reviewedWorkText(marking.reviewedWork)}
            </p>
          ) : null}
          {run.stepSubmissions.length === 0 ? (
            <p className="text-muted-foreground">Nothing submitted yet.</p>
          ) : (
            run.stepSubmissions.map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded-md border px-3 py-2">
                <span>
                  {stepById.get(s.projectStepId)?.title} · attempt {s.attemptNo}
                </span>
                <Badge variant="outline">{s.status.toLowerCase().replace(/_/g, " ")}</Badge>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {!finalized && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Final marking</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {run.finalMarkingDueAt ? (
              <p className="text-sm">
                {defense.planned || defense.undecided || defense.left
                  ? "The live defense comes first."
                  : `Please give it by ${formatIstDate(run.finalMarkingDueAt)}.`}
              </p>
            ) : null}
            {appeal ? (
              <p className="text-sm">
                The student appealed an earlier marking. Mark the work as it is, from the start: you
                don&apos;t see the first scores. The student can&apos;t change the work now
                {unfinished.length > 0
                  ? `, and these steps were never finished: ${unfinished.map((s) => s.title).join(", ")}`
                  : ""}
                .
              </p>
            ) : stepsLeft.length > 0 ? (
              <p className="text-sm">
                Not finished yet: {stepsLeft.join(", ")}. A PASS needs every step you review approved
                or handed in for the final marking. A FAIL needs the same, or a due date that has
                passed. Neither can be given while a review is waiting, and neither waits for the
                steps the student checks alone.
              </p>
            ) : defense.planned || defense.undecided || defense.left ? null : (
              <p className="text-sm">
                Everything you review is handed in, so you can give the final marking.
                {selfChecksLeft.length > 0
                  ? ` The student has not ticked off: ${selfChecksLeft.join(", ")}. The marking doesn't wait for these.`
                  : ""}
              </p>
            )}
            {notOpen ? (
              <p className="text-sm text-muted-foreground">{notOpen}</p>
            ) : (
              <FinalizeForm
                projectRunId={run.id}
                criteria={criteria}
                stepSubmissionIds={shownSubmissionIds}
              />
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function SubmittedWork({
  submission,
  files,
}: {
  submission: { repoUrl: string | null; artifactUrl: string | null; notes: string | null };
  files: Array<{ id: string; filename: string; url: string | null }>;
}) {
  return (
    <div className="space-y-1 text-sm">
      {submission.repoUrl && (
        <p>
          Repo:{" "}
          <a href={submission.repoUrl} target="_blank" rel="noreferrer" className="underline">
            {submission.repoUrl}
          </a>
        </p>
      )}
      {submission.artifactUrl && (
        <p>
          Artifact:{" "}
          <a href={submission.artifactUrl} target="_blank" rel="noreferrer" className="underline">
            {submission.artifactUrl}
          </a>
        </p>
      )}
      <p className="whitespace-pre-line text-muted-foreground">{submission.notes || "No notes."}</p>
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1">
          {files.map((f) =>
            f.url ? (
              <a
                key={f.id}
                href={f.url}
                target="_blank"
                rel="noreferrer"
                className="rounded-full border border-border px-3 py-1 text-xs font-semibold hover:bg-muted"
              >
                ⬇ {f.filename}
              </a>
            ) : (
              <span key={f.id} className="text-xs text-muted-foreground">
                {f.filename} (storage not configured)
              </span>
            ),
          )}
        </div>
      )}
    </div>
  );
}
