import { Award, ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { KickoffCall } from "@/components/learning/kickoff-call";
import { Pill, type PillTone } from "@/components/shared";
import { requireUser } from "@/lib/auth/session";
import { projectRefund, refundInWords, refundMinor } from "@/lib/commerce/project-refund";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime, istDay } from "@/lib/ist";
import {
  appealBlocker,
  appealDeadline,
  loadVerdict,
  neverHandedIn,
  neverHandedInMessage,
} from "@/lib/learning/appeals";
import {
  countDays,
  daysGivenBack,
  EXTENSION_DAYS,
  addDays,
  capToFunding,
  extensionBlocker,
  fundingLicense,
  fundingSelect,
  REVIEW_DUE_DAYS,
} from "@/lib/learning/due-dates";
import { kickoffState } from "@/lib/learning/kickoff-call";
import { vacancyOptionText } from "@/lib/learning/mentor-assignments";
import {
  hasOpenRefund,
  OWED_REFUND_WHERE,
  isBeforeKickoff,
  isPastDue,
  isStartedRun,
  isUnfinishedRun,
  OPEN_REVIEW_STATUSES,
  vacantSince,
  workNotOpenReason,
} from "@/lib/learning/project-runs";
import { paymentEnded, paymentSelect } from "@/lib/learning/reopen";
import { attemptsAllowed, isStepDone, loadRunProgress } from "@/lib/learning/review-rounds";
import { formatMoney } from "@/lib/money";
import { isStorageConfigured } from "@/lib/storage";
import { parseUuidParam } from "@/lib/route-params";

import { RequestRefundButton } from "../../orders/request-refund-button";
import { MarkingGuide } from "@/components/shared/marking-guide";

import { AppealForm } from "./appeal-form";
import { ExtendButton } from "./extend-button";
import { ScoresChoice } from "./scores-choice";
import { MilestoneSubmitForm } from "./milestone-submit-form";

export const metadata = { title: "Project workspace" };

const STATUS_HINT: Record<string, string> = {
  PENDING_KICKOFF: "We're matching you with a mentor — the kickoff call sets the schedule.",
  IN_PROGRESS: "Build, and hand in each step when it's ready.",
  IN_REVIEW: "Your mentor is reviewing your latest work. You can still finish the steps you check yourself.",
  CHANGES_REQUESTED: "Your mentor requested changes — check the feedback and resubmit.",
  DEFENSE_PENDING: "The last step is a live defense call. It isn't available yet.",
  PASSED: "Mentor-verified. Your credential is ready to share.",
  FAILED:
    "Not passed this time. The feedback below explains why. If you want to fix the work and be marked once more, contact support: our team can allow one more review.",
};

const PROJECT_STATUS_TONE: Record<string, PillTone> = {
  PENDING_KICKOFF: "neutral",
  IN_PROGRESS: "info",
  IN_REVIEW: "info",
  CHANGES_REQUESTED: "distinction",
  DEFENSE_PENDING: "distinction",
  PASSED: "success",
  FAILED: "destructive",
  WITHDRAWN: "neutral",
  REFUNDED: "neutral",
};

const REVIEW_KIND_LABEL: Record<string, string> = {
  MENTOR_CHECKPOINT: "Step review",
  MENTOR_FINAL: "Final marking",
  DEFENSE: "Live defense",
};

const MILESTONE_STATUS_TONE: Record<string, PillTone> = {
  SUBMITTED: "success",
  IN_REVIEW: "info",
  APPROVED: "success",
  CHANGES_REQUESTED: "distinction",
};

const REVIEW_DECISION_TONE: Record<string, PillTone> = {
  APPROVED: "success",
  PASS: "success",
  CHANGES_REQUESTED: "distinction",
  REJECTED: "destructive",
  FAIL: "destructive",
};

export default async function ProjectWorkspacePage({
  params,
}: {
  params: Promise<{ instanceId: string }>;
}) {
  const { instanceId: rawInstanceId } = await params;
  const instanceId = parseUuidParam(rawInstanceId);
  const session = await requireUser(`/learn/projects/${instanceId}`);

  const instance = await db.projectInstance.findUnique({
    where: { id: instanceId },
    include: {
      project: {
        include: {
          organization: { select: { displayName: true } },
        },
      },
      rubric: {
        include: {
          criteria: {
            orderBy: { position: "asc" },
            include: { levels: { orderBy: { position: "asc" } } },
          },
        },
      },
      ...paymentSelect,
      orderItem: { select: { id: true, totalMinor: true, fulfillmentStatus: true } },
      // What `paymentEnded` and `capToFunding` read, together: a second spread would replace the first.
      programEnrollment: {
        select: {
          ...paymentSelect.programEnrollment.select,
          licenseSeat: {
            select: {
              ...paymentSelect.programEnrollment.select.licenseSeat.select,
              ...fundingSelect.programEnrollment.select.licenseSeat.select,
            },
          },
        },
      },
      mentorAssignments: {
        include: { mentorProfile: { include: { user: { select: { name: true } } } } },
      },
      milestoneSubmissions: { orderBy: { submittedAt: "desc" } },
      projectReviews: {
        where: { status: "COMPLETED" },
        orderBy: { completedAt: "desc" },
        include: {
          rubricScores: {
            orderBy: { rubricCriterion: { position: "asc" } },
            include: { rubricCriterion: true },
          },
        },
      },
      credentials: { orderBy: { issuedAt: "desc" } },
    },
  });
  if (!instance || instance.userId !== session.user.id) notFound();

  const assignment = instance.mentorAssignments.find((a) => a.unassignedAt === null);
  const mentor = assignment?.mentorProfile;
  const now = new Date();
  const since = vacantSince(instance);
  // Only something that was paid for can be refunded.
  const paidItem =
    instance.orderItem && instance.orderItem.totalMinor > 0n ? instance.orderItem : null;
  const refund = paidItem ? projectRefund(instance, now) : null;
  const refundTerms = paidItem && refund ? refundInWords(refund, instance, paidItem, now) : null;
  // The same rule `submitMilestone` applies.
  const notOpen = isStartedRun(instance.status) ? workNotOpenReason(instance, now) : null;
  const { steps, plan } = await loadRunProgress(db, instance);
  const verdict = await loadVerdict(db, instance.id);
  const appeal = verdict?.appeal ?? null;
  // The same rule `submitMilestone` applies: the work stays as it was while it is marked again.
  const markedAgain = appeal?.status === "ACCEPTED" && isStartedRun(instance.status);
  const appealUntil =
    verdict?.completedAt &&
    appealBlocker(instance, verdict, now) === null &&
    !paymentEnded(instance, now)
      ? appealDeadline(verdict.completedAt)
      : null;
  const missingSteps = neverHandedIn(steps);
  const credential = instance.credentials.find((c) => !c.revokedAt) ?? instance.credentials[0];
  const allDone = steps.length > 0 && steps.every(isStepDone);
  const statusHint =
    since && instance.status === "IN_REVIEW"
      ? "Your latest submission is waiting for a new mentor."
      : (notOpen ??
        (markedAgain
          ? "Your appeal was accepted. A different mentor is marking your work once more, so you can't change it now."
          : instance.status === "PASSED" && !credential
            ? "You passed. Your credential is being prepared and will appear here within a day."
            : allDone && instance.status === "IN_PROGRESS"
              ? "Every step is done. Your mentor gives the final marking next."
              : STATUS_HINT[instance.status]));
  const refundOpen = paidItem ? await hasOpenRefund(db, paidItem.id) : false;
  const daysBack = countDays(await daysGivenBack(db, instance.id));
  const openReview = await db.projectReview.findFirst({
    where: { projectInstanceId: instance.id, status: { in: OPEN_REVIEW_STATUSES } },
    select: { turnaroundTargetAt: true },
  });
  const reviewDue = openReview ? openReview.turnaroundTargetAt : instance.finalMarkingDueAt;
  // The same rules `extendDueDate` applies.
  const extended = instance.dueAt
    ? capToFunding(instance, instance.dueAt, addDays(instance.dueAt, EXTENSION_DAYS), now)
    : null;
  const noExtension =
    extensionBlocker(
      { ...instance, notOpen, vacant: since !== null, refundOpen, markedAgain, allDone },
      now,
    ) ?? extended?.blocked ?? null;
  const licenceEnds = fundingLicense(instance)?.endsAt;
  const owedRefund = refundOpen
    ? await db.refund.findFirst({ where: { orderItemId: paidItem!.id, ...OWED_REFUND_WHERE } })
    : null;
  const submissionsByMilestone = new Map<string, typeof instance.milestoneSubmissions>();
  for (const s of instance.milestoneSubmissions) {
    const list = submissionsByMilestone.get(s.milestoneId) ?? [];
    list.push(s);
    submissionsByMilestone.set(s.milestoneId, list);
  }
  // The same rules `submitMilestone` applies. A step the student checks alone never waits for a review.
  const open = !refundOpen && !notOpen && !markedAgain;
  const canSubmit = open && ["IN_PROGRESS", "CHANGES_REQUESTED"].includes(instance.status);
  const canSelfCheck = open && (canSubmit || instance.status === "IN_REVIEW");

  // Until the call is over, and after it only when it was missed. An open refund stops the call too.
  const missed = instance.kickoffOutcome !== null && instance.kickoffOutcome !== "HELD";
  const showKickoff =
    isStartedRun(instance.status) &&
    !refundOpen &&
    (missed || (assignment !== undefined && kickoffState(instance, now) !== "over"));

  const storageReady = isStorageConfigured();

  return (
    <div className="space-y-6">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div>
          <Link
            href="/learn/projects"
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm font-semibold transition-colors"
          >
            <ChevronLeft className="size-4" />
            My projects
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
              {instance.project.title}
            </h1>
            <Pill tone="distinction">{instance.project.tier.toLowerCase()}</Pill>
            <Pill tone={PROJECT_STATUS_TONE[instance.status] ?? "neutral"}>
              {instance.status.toLowerCase().replace(/_/g, " ")}
            </Pill>
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            {instance.project.organization.displayName}
            {mentor ? ` · mentor: ${mentor.user.name} (${mentor.level.toLowerCase()})` : ""}
            {instance.mentorKickoffAt
              ? ` · kickoff ${formatIstDateTime(instance.mentorKickoffAt)}`
              : ""}
          </p>
          {statusHint ? <p className="mt-3 text-sm font-semibold">{statusHint}</p> : null}
          {since && !refundOpen ? (
            <div className="border-border bg-muted/30 mt-3 rounded-2xl border p-4 text-sm">
              <p className="font-bold">Your mentor is no longer available</p>
              <p className="text-muted-foreground mt-1">
                We&apos;re finding a new one.{" "}
                {notOpen || markedAgain
                  ? "Your due date will move by the days you wait."
                  : "You can keep handing in work, and your due date will move by the days you wait."}{" "}
                {vacancyOptionText({
                  paid: paidItem !== null,
                  beforeKickoff: isBeforeKickoff(instance, now),
                  since,
                  now,
                })}
              </p>
            </div>
          ) : null}
          {refundOpen ? (
            <p className="text-muted-foreground mt-3 text-sm">
              {owedRefund
                ? `Your refund of ${formatMoney(owedRefund.amountMinor, owedRefund.currency)} is approved, but the money has not gone out yet. We're working on it, and you don't have to do anything. The project waits until this is settled.`
                : "You've asked for a refund. We'll decide it before work on this project goes on."}
            </p>
          ) : paidItem && refund && refundTerms && refund.why !== "OVER" ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {refund.share === "NONE" ? null : (
                <RequestRefundButton
                  orderItemId={paidItem.id}
                  project={{
                    terms: refundTerms,
                    amountMinor: refundMinor(refund, paidItem.totalMinor).toString(),
                  }}
                />
              )}
              <span className="text-muted-foreground max-w-xl text-xs">{refundTerms}</span>
            </div>
          ) : null}
          {credential && (
            <>
              <Link
                href={`/verify/${credential.verificationCode}`}
                className="text-primary mt-3 inline-flex items-center gap-1.5 text-sm font-bold hover:underline"
              >
                <Award className="size-4" />
                Credential: {credential.verificationCode}
              </Link>
              {credential.revokedAt ? null : (
                <ScoresChoice credentialId={credential.id} shown={credential.showScores} />
              )}
            </>
          )}
          {appealUntil && missingSteps.length > 0 ? (
            <p className="text-muted-foreground mt-3 text-sm">{neverHandedInMessage(missingSteps)}</p>
          ) : appealUntil && refundOpen ? (
            <p className="text-muted-foreground mt-3 text-sm">
              We decide your refund first. If it&apos;s declined, you can still appeal the final
              marking until {formatIstDate(appealUntil)}.
            </p>
          ) : appealUntil ? (
            <AppealForm projectInstanceId={instance.id} until={formatIstDate(appealUntil)} />
          ) : null}
          {appeal?.status === "OPEN" ? (
            <p className="mt-3 text-sm">
              You appealed this final marking. Our team will decide, and you&apos;ll get a
              notification.{refundOpen ? " We decide your refund first." : ""}
            </p>
          ) : null}
          {appeal?.status === "DECLINED" ? (
            <div className="border-border bg-muted/30 mt-3 rounded-2xl border p-4 text-sm">
              <p className="font-bold">Your appeal was declined</p>
              <p className="text-muted-foreground mt-1 whitespace-pre-line">
                {appeal.decisionNote}
              </p>
            </div>
          ) : null}
        </div>

        {showKickoff ? (
          <div className="border-border bg-card space-y-3 rounded-2xl border p-5 text-sm">
            <p className="font-extrabold">Your kickoff</p>
            <KickoffCall
              run={instance}
              hasLink={Boolean(assignment?.kickoffUrl)}
              now={now}
              viewer="student"
            />
          </div>
        ) : null}

        {instance.dueAt && isStartedRun(instance.status) && !markedAgain ? (
          <div className="border-border bg-card space-y-2 rounded-2xl border p-5 text-sm">
            <p className="font-extrabold">
              {isPastDue(instance.dueAt, now) && !allDone ? "Past its due date: " : "Due on "}
              {formatIstDate(instance.dueAt)}
            </p>
            {isPastDue(instance.dueAt, now) && !allDone && !reviewDue && !refundOpen && !notOpen ? (
              <p>You can still hand in work, but your mentor may now mark the project as it is.</p>
            ) : null}
            {reviewDue && !refundOpen && !notOpen ? (
              <p className="text-muted-foreground">
                Your mentor is asked to answer by {formatIstDate(reviewDue)}, {REVIEW_DUE_DAYS} days
                after your work came in. If it takes longer, your due date moves by the extra days.
              </p>
            ) : null}
            {daysBack > 0 ? (
              <p className="text-muted-foreground">
                Days added to your due date so far because your project had to wait: {daysBack}.
              </p>
            ) : null}
            {licenceEnds && istDay(licenceEnds) < istDay(instance.dueAt) ? (
              <p>
                The licence that pays for this project ends on {formatIstDate(licenceEnds)}. Unless it is
                renewed, the project ends on that day.
              </p>
            ) : null}
            {noExtension === null && extended?.dueAt ? (
              <div className="flex flex-wrap items-center gap-3">
                <ExtendButton
                  projectInstanceId={instance.id}
                  days={istDay(extended.dueAt) - istDay(instance.dueAt)}
                />
                <span className="text-muted-foreground">
                  You can do this once. Your new due date would be{" "}
                  {formatIstDate(extended.dueAt)}. It doesn&apos;t change what
                  you can get refunded.
                </span>
              </div>
            ) : allDone || refundOpen || notOpen || since ? null : (
              <p className="text-muted-foreground">{noExtension}</p>
            )}
          </div>
        ) : null}

        <div className="border-border bg-card rounded-2xl border p-5 text-sm">
          <p className="font-extrabold">
            Mentor reviews used: {plan.used} of {plan.allowed}
          </p>
          <p className="text-muted-foreground mt-1">
            {!isUnfinishedRun(instance.status)
              ? ""
              : plan.leftForSteps > 0
                ? `Left: ${plan.leftForSteps} for the steps your mentor reviews, and 1 for the final marking. `
                : plan.left > 0
                  ? "The one that is left is your final marking. "
                  : "None are left. "}
            Steps you check yourself don&apos;t use a review.
          </p>
          <details className="mt-3">
            <summary className="cursor-pointer font-semibold">The brief</summary>
            <p className="mt-2 whitespace-pre-line">{instance.brief}</p>
          </details>
          <details className="mt-2">
            <summary className="cursor-pointer font-semibold">How your work is marked</summary>
            <div className="mt-2">
              <MarkingGuide criteria={instance.rubric.criteria} />
            </div>
          </details>
        </div>

        <div className="space-y-4">
          {steps.map((m, i) => {
            const subs = submissionsByMilestone.get(m.id) ?? [];
            const latest = subs[0];
            const selfCheck = !m.isReviewCheckpoint;
            const statusLabel = (status: string) =>
              status === "SUBMITTED"
                ? selfCheck
                  ? "done"
                  : "handed in for the final marking"
                : status.toLowerCase().replace(/_/g, " ");
            const reviewNext = plan.canReview(m.id);
            const canHandIn =
              (selfCheck ? canSelfCheck : canSubmit) && latest?.status !== "APPROVED";
            const outOfAttempts = (latest?.attemptNo ?? 0) >= attemptsAllowed(instance);
            return (
              <div key={m.id} className="border-border bg-card rounded-2xl border p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-base font-extrabold">
                    {i + 1}. {m.title}
                  </span>
                  <span className="flex flex-wrap gap-2">
                    <Pill tone={selfCheck ? "neutral" : "info"}>
                      {selfCheck ? "you check this" : "mentor reviews this"}
                    </Pill>
                    {latest && (
                      <Pill tone={MILESTONE_STATUS_TONE[latest.status] ?? "neutral"}>
                        {statusLabel(latest.status)}
                      </Pill>
                    )}
                  </span>
                </div>
                <p className="text-muted-foreground mt-2 text-sm">{m.description}</p>
                {subs.length > 0 && (
                  <div className="text-muted-foreground mt-3 space-y-1 text-xs">
                    {subs.map((s) => (
                      <p key={s.id}>
                        {selfCheck ? "" : `Attempt ${s.attemptNo} · `}
                        {formatIstDate(s.submittedAt)} · {statusLabel(s.status)}
                        {s.repoUrl ? (
                          <>
                            {" · "}
                            <a
                              href={s.repoUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-primary font-semibold hover:underline"
                            >
                              repo
                            </a>
                          </>
                        ) : null}
                      </p>
                    ))}
                  </div>
                )}
                {canHandIn && outOfAttempts && (
                  <p className="mt-3 text-sm">
                    You&apos;ve handed in this step as often as you can.{" "}
                    {selfCheck
                      ? "What you handed in last counts."
                      : "If you need to change it, contact support."}
                  </p>
                )}
                {canHandIn && !outOfAttempts && (
                  <div className="mt-3 space-y-2">
                    <p className="text-muted-foreground text-xs">
                      {selfCheck
                        ? "Check this step yourself and mark it as done. You can add a link or a note for your mentor to see in the final marking."
                        : reviewNext
                          ? `This will be review ${plan.used + 1} of ${plan.allowed}.`
                          : `This step has no review of its own left. Hand in your ${latest ? "fixed " : ""}work here, and your mentor judges it in the final marking.`}
                    </p>
                    <MilestoneSubmitForm
                      projectInstanceId={instance.id}
                      milestoneId={m.id}
                      storageReady={storageReady}
                      mode={selfCheck ? "self-check" : reviewNext ? "review" : "final"}
                      done={latest?.status === "SUBMITTED"}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {instance.projectReviews.length > 0 && (
          <div className="space-y-3">
            <h2 className="text-base font-extrabold">Mentor feedback</h2>
            {instance.projectReviews.map((r) => (
              <div key={r.id} className="border-border bg-card rounded-2xl border p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold">
                    {REVIEW_KIND_LABEL[r.kind] ?? r.kind.toLowerCase().replace(/_/g, " ")}
                  </span>
                  <span className="flex items-center gap-2">
                    {r.overallScoreBps != null && (
                      <span className="text-sm font-extrabold tabular-nums">
                        {Math.round(r.overallScoreBps / 100)}%
                      </span>
                    )}
                    {r.decision && (
                      <Pill tone={REVIEW_DECISION_TONE[r.decision] ?? "neutral"}>
                        {r.decision.toLowerCase()}
                      </Pill>
                    )}
                  </span>
                </div>
                <p className="mt-2 text-sm whitespace-pre-line">{r.summary ?? ""}</p>
                {r.rubricScores.length > 0 && (
                  <div className="text-muted-foreground mt-3 grid gap-1 text-xs sm:grid-cols-3">
                    {r.rubricScores.map((s) => (
                      <p key={s.id}>
                        {s.rubricCriterion.name}: {Math.round(s.scoreBps / 100)}%
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
