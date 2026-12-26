import { Award, ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { CalendarLinks } from "@/components/learning/calendar-links";
import { Pill, type PillTone } from "@/components/shared";
import { requireUser } from "@/lib/auth/session";
import { kickoffEvent } from "@/lib/calendar";
import { PROJECT_REFUND_SHORT } from "@/lib/commerce/refund-terms";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { vacancyOptionText } from "@/lib/learning/mentor-assignments";
import {
  hasOpenRefund,
  isBeforeKickoff,
  projectRefundOption,
  isStartedRun,
  vacantSince,
  workNotOpenReason,
} from "@/lib/learning/project-runs";
import { grantedReviewRounds, reviewRounds } from "@/lib/learning/review-rounds";
import { isStorageConfigured } from "@/lib/storage";
import { parseUuidParam } from "@/lib/route-params";

import { RequestRefundButton } from "../../orders/request-refund-button";
import { MilestoneSubmitForm } from "./milestone-submit-form";

export const metadata = { title: "Project workspace" };

const STATUS_HINT: Record<string, string> = {
  PENDING_KICKOFF: "We're matching you with a mentor — the kickoff call sets the schedule.",
  IN_PROGRESS: "Build. Submit each milestone when it's ready for review.",
  IN_REVIEW: "Your mentor is reviewing the latest submission.",
  CHANGES_REQUESTED: "Your mentor requested changes — check the feedback and resubmit.",
  DEFENSE_PENDING: "The last step is a live defense call. It isn't available yet.",
  PASSED: "Mentor-verified. Your credential is live.",
  FAILED: "Not passed this time — the feedback below explains why.",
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

const MILESTONE_STATUS_TONE: Record<string, PillTone> = {
  SUBMITTED: "neutral",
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
          milestones: { orderBy: { position: "asc" } },
        },
      },
      orderItem: { select: { id: true, totalMinor: true } },
      mentorAssignments: {
        include: { mentorProfile: { include: { user: { select: { name: true } } } } },
      },
      milestoneSubmissions: { orderBy: { submittedAt: "desc" } },
      projectReviews: {
        where: { status: "COMPLETED" },
        orderBy: { completedAt: "desc" },
        include: { rubricScores: { include: { rubricCriterion: true } } },
      },
      credentials: true,
    },
  });
  if (!instance || instance.userId !== session.user.id) notFound();

  const mentor = instance.mentorAssignments.find((a) => a.unassignedAt === null)?.mentorProfile;
  const now = new Date();
  const since = vacantSince(instance);
  // Only something that was paid for can be refunded.
  const paidItem =
    instance.orderItem && instance.orderItem.totalMinor > 0n ? instance.orderItem : null;
  const refundOption = paidItem ? projectRefundOption(instance, now) : null;
  // The same rule `submitMilestone` applies.
  const notOpen = isStartedRun(instance.status) ? workNotOpenReason(instance, now) : null;
  const statusHint =
    since && instance.status === "IN_REVIEW"
      ? "Your latest submission is waiting for a new mentor."
      : (notOpen ?? STATUS_HINT[instance.status]);
  const refundOpen = paidItem ? await hasOpenRefund(db, paidItem.id) : false;
  const submissionsByMilestone = new Map<string, typeof instance.milestoneSubmissions>();
  for (const s of instance.milestoneSubmissions) {
    const list = submissionsByMilestone.get(s.milestoneId) ?? [];
    list.push(s);
    submissionsByMilestone.set(s.milestoneId, list);
  }
  const canSubmit =
    ["IN_PROGRESS", "CHANGES_REQUESTED"].includes(instance.status) && !refundOpen && !notOpen;
  const granted = await grantedReviewRounds(
    db,
    instance.milestoneSubmissions.map((s) => s.id),
  );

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
          {isStartedRun(instance.status) && instance.mentorKickoffAt && instance.mentorKickoffAt > now ? (
            <CalendarLinks
              event={kickoffEvent({ ...instance, mentorKickoffAt: instance.mentorKickoffAt })}
              downloadHref={`/api/calendar/kickoff/${instance.id}`}
              className="text-muted-foreground mt-2"
            />
          ) : null}
          {since && !refundOpen ? (
            <div className="border-border bg-muted/30 mt-3 rounded-2xl border p-4 text-sm">
              <p className="font-bold">Your mentor is no longer available</p>
              <p className="text-muted-foreground mt-1">
                We&apos;re finding a new one.{" "}
                {notOpen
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
              You&apos;ve asked for a refund. We&apos;ll decide it before work on this project goes
              on.
            </p>
          ) : paidItem && refundOption ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <RequestRefundButton orderItemId={paidItem.id} />
              {refundOption === "PRE_KICKOFF" ? (
                <span className="text-muted-foreground text-xs">{PROJECT_REFUND_SHORT}</span>
              ) : null}
            </div>
          ) : null}
          {instance.credentials[0] && (
            <Link
              href={`/verify/${instance.credentials[0].verificationCode}`}
              className="text-primary mt-3 inline-flex items-center gap-1.5 text-sm font-bold hover:underline"
            >
              <Award className="size-4" />
              Credential: {instance.credentials[0].verificationCode}
            </Link>
          )}
        </div>

        <div className="space-y-4">
          {instance.project.milestones.map((m, i) => {
            const subs = submissionsByMilestone.get(m.id) ?? [];
            const latest = subs[0];
            const rounds = reviewRounds(subs, granted);
            return (
              <div key={m.id} className="border-border bg-card rounded-2xl border p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-base font-extrabold">
                    {i + 1}. {m.title}
                  </span>
                  <span className="flex gap-2">
                    {m.isReviewCheckpoint && <Pill tone="info">mentor review</Pill>}
                    {latest && (
                      <Pill tone={MILESTONE_STATUS_TONE[latest.status] ?? "neutral"}>
                        {latest.status.toLowerCase().replace(/_/g, " ")}
                      </Pill>
                    )}
                  </span>
                </div>
                <p className="text-muted-foreground mt-2 text-sm">{m.description}</p>
                {subs.length > 0 && (
                  <div className="text-muted-foreground mt-3 space-y-1 text-xs">
                    {subs.map((s) => (
                      <p key={s.id}>
                        Attempt {s.attemptNo} of {rounds.allowed} · {formatIstDate(s.submittedAt)} ·{" "}
                        {s.status.toLowerCase().replace(/_/g, " ")}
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
                {rounds.exhausted && !refundOpen && isStartedRun(instance.status) && (
                  <p className="mt-3 text-sm">
                    You&apos;ve used all {rounds.allowed} attempts at this milestone, so it can&apos;t
                    be handed in again. Your mentor gives the final verdict next. If you think you
                    need one more attempt, contact support.
                  </p>
                )}
                {canSubmit && latest?.status !== "APPROVED" && rounds.used < rounds.allowed && (
                  <div className="mt-3 space-y-2">
                    <p className="text-muted-foreground text-xs">
                      This will be attempt {rounds.used + 1} of {rounds.allowed}.
                    </p>
                    <MilestoneSubmitForm
                      projectInstanceId={instance.id}
                      milestoneId={m.id}
                      storageReady={storageReady}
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
                    {r.kind.toLowerCase().replace(/_/g, " ")}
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
