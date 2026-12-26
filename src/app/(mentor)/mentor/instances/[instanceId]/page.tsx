import Link from "next/link";
import { notFound } from "next/navigation";

import {
  KickoffActions,
  KickoffLinkDialog,
  KickoffOutcomeButtons,
} from "@/components/learning/kickoff-actions";
import { KickoffCall } from "@/components/learning/kickoff-call";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { appealBeingMarked } from "@/lib/learning/appeals";
import { kickoffMoveBlocker } from "@/lib/learning/kickoff";
import { KICKOFF_WAIT_MINUTES, kickoffState } from "@/lib/learning/kickoff-call";
import { isStartedRun, workNotOpenReason } from "@/lib/learning/project-runs";
import { isStepDone, loadRunProgress } from "@/lib/learning/review-rounds";
import { KICKOFF_OUTCOMES } from "@/lib/validation/mentor";
import { getSignedReadUrl, isStorageConfigured } from "@/lib/storage";
import { parseUuidParam } from "@/lib/route-params";

import { MarkingGuide } from "@/components/shared/marking-guide";

import { FinalizeForm, ReviewForm } from "./review-forms";

export const metadata = { title: "Review project" };

export default async function MentorInstancePage({
  params,
}: {
  params: Promise<{ instanceId: string }>;
}) {
  const { instanceId: rawInstanceId } = await params;
  const instanceId = parseUuidParam(rawInstanceId);
  const session = await requireUser(`/mentor/instances/${instanceId}`);

  const assignment = await db.mentorAssignment.findFirst({
    where: {
      projectInstanceId: instanceId,
      unassignedAt: null,
      // Same predicate as `requireMentorOfInstance` — a suspended mentor keeps
      // the assignment row but must lose the learner's work and email.
      mentorProfile: { userId: session.user.id, status: "ACTIVE" },
    },
  });
  if (!assignment) notFound();

  const instance = await db.projectInstance.findUnique({
    where: { id: instanceId },
    include: {
      user: { select: { name: true, email: true } },
      mentorAssignments: { select: { role: true, unassignedAt: true } },
      project: true,
      rubric: {
        include: {
          criteria: {
            orderBy: { position: "asc" },
            include: { levels: { orderBy: { position: "asc" } } },
          },
        },
      },
      milestoneSubmissions: {
        orderBy: { submittedAt: "desc" },
        include: { files: { include: { mediaAsset: { select: { filename: true } } } } },
      },
      projectReviews: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!instance) notFound();

  const pendingReviews = instance.projectReviews.filter(
    (r) => r.status === "PENDING" || r.status === "IN_PROGRESS",
  );
  const { steps, plan } = await loadRunProgress(db, instance);
  const milestoneById = new Map(steps.map((m) => [m.id, m]));
  const submissionById = new Map(instance.milestoneSubmissions.map((s) => [s.id, s]));
  const finalized = ["PASSED", "FAILED", "REFUNDED", "WITHDRAWN"].includes(instance.status);

  const now = new Date();
  const notOpen = workNotOpenReason(instance, now);
  const kickoff = kickoffState(instance, now);
  const hasLink = Boolean(assignment.kickoffUrl);
  // The same rules `recordKickoffOutcome` applies.
  const canReport =
    assignment.role === "PRIMARY" &&
    !instance.kickoffOutcome &&
    instance.mentorKickoffAt !== null &&
    instance.mentorKickoffAt <= now &&
    assignment.assignedAt <= instance.mentorKickoffAt;
  const criteria = instance.rubric.criteria.map((c) => ({
    id: c.id,
    name: c.name,
    weightBps: c.weightBps,
    levels: c.levels.map((l) => ({ id: l.id, label: l.label, scoreBps: l.scoreBps })),
  }));
  const appeal = await appealBeingMarked(db, instance.id);
  const stepsLeft = steps.filter((s) => !isStepDone(s)).map((s) => s.title);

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
          <h1 className="text-2xl font-semibold tracking-tight">{instance.project.title}</h1>
          <Badge>{instance.project.tier.toLowerCase()}</Badge>
          <Badge variant="outline">{instance.status.toLowerCase().replace(/_/g, " ")}</Badge>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Student: {instance.user.name} · {instance.user.email}
          {instance.dueAt
            ? ` · due ${formatIstDate(instance.dueAt)}`
            : ""}
          {instance.mentorKickoffAt
            ? ` · kickoff ${formatIstDateTime(instance.mentorKickoffAt)}`
            : ""}
        </p>
      </div>

      {isStartedRun(instance.status) ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">The kickoff</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <KickoffCall run={instance} hasLink={hasLink} now={now} viewer="mentor" />
            <div className="flex flex-wrap gap-2">
              {kickoff !== "over" ? (
                <KickoffLinkDialog projectInstanceId={instance.id} hasLink={hasLink} />
              ) : null}
              {/* The same rule `rescheduleKickoff` applies. */}
              {kickoffMoveBlocker(instance, { isStaff: false }, now) === null ? (
                <KickoffActions
                  projectInstanceId={instance.id}
                  scheduled={instance.mentorKickoffAt !== null && instance.mentorKickoffAt > now}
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
                <KickoffOutcomeButtons projectInstanceId={instance.id} recorded={null} />
              </div>
            ) : null}
            {instance.kickoffOutcome ? (
              <p>On record: {KICKOFF_OUTCOMES[instance.kickoffOutcome].toLowerCase()}.</p>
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
                    Dates: {instance.dueAt ? `the project is due ${formatIstDate(instance.dueAt)}` : "the due date is not set yet"}.
                    Agree when each step is handed in.
                  </li>
                </ol>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {pendingReviews.map((review) => {
        const submission = review.milestoneSubmissionId
          ? submissionById.get(review.milestoneSubmissionId)
          : null;
        const milestone = submission ? milestoneById.get(submission.milestoneId) : null;
        if (!submission || !milestone) return null;
        return (
          <Card key={review.id} className="border-primary/50">
            <CardHeader>
              <CardTitle className="text-base">
                Awaiting review: {milestone.title}{" "}
                <span className="font-normal text-muted-foreground">
                  (review {plan.used} of {plan.allowed})
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {review.turnaroundTargetAt ? (
                <p className="text-sm">Please review it by {formatIstDate(review.turnaroundTargetAt)}.</p>
              ) : null}
              <SubmittedWork submission={submission} files={fileLinks.get(submission.id) ?? []} />
              {!plan.canReview(milestone.id) ? (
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
          <MarkingGuide criteria={instance.rubric.criteria} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Submission history</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {instance.milestoneSubmissions.length === 0 ? (
            <p className="text-muted-foreground">Nothing submitted yet.</p>
          ) : (
            instance.milestoneSubmissions.map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded-md border px-3 py-2">
                <span>
                  {milestoneById.get(s.milestoneId)?.title} · attempt {s.attemptNo}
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
            {instance.finalMarkingDueAt ? (
              <p className="text-sm">Please give it by {formatIstDate(instance.finalMarkingDueAt)}.</p>
            ) : null}
            {appeal ? (
              <p className="text-sm">
                The student appealed an earlier marking. Mark the work as it is, from the start: you
                don&apos;t see the first scores. The student can&apos;t change the work now
                {stepsLeft.length > 0
                  ? `, and these steps were never finished: ${stepsLeft.join(", ")}`
                  : ""}
                .
              </p>
            ) : stepsLeft.length > 0 ? (
              <p className="text-sm">
                Not finished yet: {stepsLeft.join(", ")}. A PASS needs every step you review approved
                or handed in for the final marking. A FAIL needs every step finished, or a due date
                that has passed. Days a review was late are added to that date first.
              </p>
            ) : (
              <p className="text-sm">Every step is done, so you can give the final marking.</p>
            )}
            {notOpen ? (
              <p className="text-sm text-muted-foreground">{notOpen}</p>
            ) : (
              <FinalizeForm projectInstanceId={instance.id} criteria={criteria} />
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
