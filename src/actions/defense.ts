"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { tellClassChange, whileJoining } from "@/lib/class-changes";
import { postMentorFee } from "@/lib/commerce/mentor-fees";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime, istDay, istDayStart } from "@/lib/ist";
import { currentCall, planCall, setOutcome } from "@/lib/learning/calls";
import {
  type DefensePlan,
  defenseUsedUp,
  loadDefense,
  MENTOR_DEFENSE_MAX_DAYS,
  noDefenseReason,
} from "@/lib/learning/defense";
import { heldByRefund, reportBlocker } from "@/lib/learning/defense-call";
import {
  addDays,
  dueDateMoved,
  fundingLicense,
  fundingSelect,
  giveDaysBack,
  lateNow,
  lateSpan,
  reviewDueAt,
} from "@/lib/learning/due-dates";
import { heldKickoffSelect, kickoffManagerWhere, kickoffMentorWhere } from "@/lib/learning/kickoff";
import { DAY_MS, hasOpenRefund, isStartedRun, lockRun } from "@/lib/learning/project-runs";
import { loadRunSteps, readyForFinalMarking, stepsToMark } from "@/lib/learning/review-rounds";
import { requireMentorOfRun, requireOpenForWork } from "@/lib/learning/run-guards";
import { meetingLinkSchema } from "@/lib/meeting-link";
import { notify } from "@/lib/notices";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { sendChangeNow } from "@/lib/reminders";
import { ActionError, adminActionClient, authActionClient } from "@/lib/safe-action";
import { DEFENSE_OUTCOMES, kickoffOutcomeSchema } from "@/lib/validation/mentor";

/**
 * The live defense: the mentor or staff plan it, either side reports that the other did not come, and the mentor records
 * PASS or FAIL with a reason. It is never recorded. Everything is decided under the run's lock. Why: ADR 0040.
 */

const DEFENSE_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };
const NOT_YOURS = "There is no project in progress here with a live defense for you.";
const CHANGED = "The project changed meanwhile. Reload and retry.";

const runSelect = {
  id: true,
  userId: true,
  sellerOrganizationId: true,
  status: true,
  dueAt: true,
  orderItemId: true,
  projectVersionId: true,
  extraDefenses: true,
  orderItem: heldKickoffSelect.orderItem,
  project: { select: { product: { select: { title: true } } } },
  mentorAssignments: {
    where: kickoffMentorWhere(),
    select: { id: true, mentorProfile: { select: { userId: true } } },
  },
  ...fundingSelect,
} satisfies Prisma.ProjectRunSelect;

type Run = Prisma.ProjectRunGetPayload<{ select: typeof runSelect }>;

/** Locks the run and reads it with its defenses. `where` proves that the caller may act on it. */
async function lockDefense(tx: Prisma.TransactionClient, projectRunId: string, where: Prisma.ProjectRunWhereInput) {
  await lockRun(tx, projectRunId);
  const run = await tx.projectRun.findFirst({ where: { AND: [{ id: projectRunId }, where] }, select: runSelect });
  if (!run || !isStartedRun(run.status)) throw new ActionError(NOT_YOURS);
  if (await hasOpenRefund(tx, run.orderItemId)) {
    throw new ActionError("The student has a refund open for this project. It must be decided first.");
  }
  await requireOpenForWork(tx, projectRunId);
  return { run, defense: await loadDefense(tx, projectRunId) };
}

/** Moves the due date by the days the student waited, and sets when the mentor's next part is due. */
async function setMarkingDue(
  tx: Prisma.TransactionClient,
  run: Run,
  due: Date | null,
  days: number,
  why: string,
) {
  const dueAt = run.dueAt && addDays(run.dueAt, days);
  const { count } = await tx.projectRun.updateMany({
    where: { id: run.id, status: run.status },
    data: { finalMarkingDueAt: due, dueAt },
  });
  if (count !== 1) throw new ActionError(CHANGED);
  if (days > 0 && dueAt) await notify(tx, dueDateMoved(run, `${why}, so you get days back: ${days}.`, dueAt));
}

function refresh(projectRunId: string) {
  revalidatePath("/admin/projects");
  revalidatePath(`/learn/projects/${projectRunId}`);
  revalidatePath(`/mentor/instances/${projectRunId}`);
}

/** The mentor or staff set the time and the meeting link of a defense, move it, or change only its link. */
export const planDefense = authActionClient
  .inputSchema(z.object({ projectRunId: z.uuid(), startsAt: z.coerce.date(), joinUrl: meetingLinkSchema }))
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, startsAt, joinUrl } = parsedInput;
    const { user } = ctx.session;
    const isStaff = isPlatformAdmin(user.role);
    const actor = { userId: user.id, kind: isStaff ? ("ADMIN" as const) : ("USER" as const) };
    const change = await db.$transaction(async (tx) => {
      const { run, defense } = await lockDefense(tx, projectRunId, kickoffManagerWhere({ id: user.id, isStaff }));
      const now = new Date();
      const title = run.project.product.title;
      const { planned } = defense;
      const audit = (field: string, before: string | null, after: string) =>
        writeAudit(tx, {
          actorId: user.id,
          actorKind: actor.kind,
          organizationId: run.sellerOrganizationId,
          action: "project.defense.planned",
          entityType: "ProjectRun",
          entityId: run.id,
          changes: [{ field, before, after }],
        });
      // Whoever would come at the old time must hear of it before that.
      const first =
        planned && planned.scheduledStartAt > now && planned.scheduledStartAt < startsAt
          ? planned.scheduledStartAt
          : startsAt;
      const tell = (words: { title: string; body: string }, until = first) =>
        tellClassChange(tx, { id: run.id, startsAt: until }, [
          {
            userId: run.userId,
            category: "PROJECT",
            ...words,
            actionUrl: `/learn/projects/${run.id}`,
          },
          // Whoever planned it knows.
          ...run.mentorAssignments
            .filter((a) => a.mentorProfile.userId !== user.id)
            .map((a) => ({
              userId: a.mentorProfile.userId,
              category: "MENTOR" as const,
              ...words,
              actionUrl: `/mentor/instances/${run.id}`,
            })),
        ]);

      if (planned && planned.scheduledStartAt.getTime() === startsAt.getTime()) {
        if (planned.joinUrl === joinUrl) throw new ActionError("That is already the time and the link.");
        const { count } = await tx.liveSession.updateMany({
          where: { id: planned.id, outcome: null },
          data: { joinUrl },
        });
        if (count !== 1) throw new ActionError(CHANGED);
        // The log is permanent, so it never holds a link.
        await audit("defenseLink", "set", "replaced");
        return tell(
          {
            title: "Your live defense has a new meeting link",
            body: `The time is still ${formatIstDateTime(startsAt)}. Join from the project page, not from an old meeting.`,
          },
          whileJoining(startsAt),
        );
      }

      const [host] = run.mentorAssignments;
      if (!host) throw new ActionError("Assign a mentor first. A live defense is planned with a mentor.");
      if (defense.undecided) throw new ActionError("Record how the last live defense went first.");
      if (!planned && !defense.left) throw new ActionError(noDefenseReason(defense));
      if (planned && planned.scheduledStartAt <= now && !heldByRefund(run, planned)) {
        throw new ActionError("The time of the live defense has passed. Report what happened first.");
      }
      const steps = await loadRunSteps(tx, run);
      if (!readyForFinalMarking(steps)) {
        throw new ActionError("The live defense comes once the student has handed in every step that you review.");
      }
      if (startsAt <= now) throw new ActionError("The live defense must be in the future.");
      if (!isStaff && startsAt.getTime() > now.getTime() + MENTOR_DEFENSE_MAX_DAYS * DAY_MS) {
        throw new ActionError(
          `Choose a time in the next ${MENTOR_DEFENSE_MAX_DAYS} days, or ask our team to set a later one.`,
        );
      }
      const licence = fundingLicense(run);
      if (licence && licence.endsAt <= startsAt) {
        throw new ActionError(
          `The licence that pays for this project ends on ${formatIstDate(licence.endsAt)}, and the project with it. Choose an earlier time.`,
        );
      }

      const before = currentCall(defense.calls.filter((call) => call !== planned));
      const missed = before?.outcome === "MENTOR_ABSENT" ? before : null;
      const days = await giveDaysBack(
        tx,
        run,
        {
          LATE_REVIEW: [
            ...(await lateNow(tx, run.id, now)),
            // The days from the missed one to the new one, as after a missed kickoff.
            ...(missed ? [lateSpan(missed.scheduledStartAt, startsAt)] : []),
          ],
        },
        actor,
      );
      await planCall(
        tx,
        run,
        "DEFENSE",
        defense.calls,
        { startsAt, host: { ...host, joinUrl } },
        { userId: user.id, at: now },
      );
      // The final marking follows the defense.
      await setMarkingDue(
        tx,
        run,
        reviewDueAt(startsAt),
        days,
        missed ? "Your mentor missed the live defense" : "Your mentor took longer than 3 days to plan the live defense",
      );
      await audit("defenseAt", planned?.scheduledStartAt.toISOString() ?? null, startsAt.toISOString());
      return tell({
        title: planned ? "Live defense rescheduled" : "Live defense planned",
        body: `The live defense of “${title}” is ${planned ? "now " : ""}${formatIstDateTime(startsAt)}. It is a call about the work, and it is not recorded.`,
      });
    }, DEFENSE_TX_OPTIONS);
    sendChangeNow(change);
    refresh(projectRunId);
    return { ok: true };
  });

/** What each report means for the student. */
function reportNews(outcome: keyof typeof DEFENSE_OUTCOMES, defense: DefensePlan): string {
  if (outcome === "HELD") return "Your mentor records how it went.";
  if (outcome === "MENTOR_ABSENT") {
    return "We're sorry. You'll get a new time, it costs you nothing, and your due date moves by the days you lose.";
  }
  return defense.left
    ? "You get one free new call, and your mentor or our team sets the time. If you miss that one too, only our team can allow another."
    : "You have already had your one free new call, so your mentor gives the final marking next. Contact support if there was a good reason.";
}

/**
 * Records that a defense did not take place. The student can say that the mentor did not come, and the mentor who did not
 * come: each once, 15 minutes after the start. Staff can report too, and can correct a report until the next defense is
 * held: also to "it was held", after which the mentor records how it went. No report pays a fee or opens a refund.
 */
export const reportDefense = authActionClient
  .inputSchema(
    z.object({
      projectRunId: z.uuid(),
      /** The call on the page, so a report that arrives late is not about the next one. */
      callId: z.uuid(),
      outcome: kickoffOutcomeSchema,
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, callId, outcome } = parsedInput;
    const { user } = ctx.session;
    const isStaff = isPlatformAdmin(user.role);
    await db.$transaction(async (tx) => {
      const { run, defense } = await lockDefense(
        tx,
        projectRunId,
        isStaff ? {} : { OR: [{ userId: user.id }, kickoffManagerWhere({ id: user.id, isStaff })] },
      );
      const now = new Date();
      const call = defense.calls.find((c) => c.id === callId);
      const { planned } = defense;
      const lastReported = currentCall(defense.calls.filter((c) => c !== planned));
      if (!call || (call !== planned && call !== lastReported)) throw new ActionError(CHANGED);
      if (call.projectReviews.length > 0) throw new ActionError("This live defense is already decided.");
      if (call.outcome === outcome) throw new ActionError("That is already on record.");
      if (!isStaff) {
        if (call !== planned) {
          throw new ActionError("This live defense is already reported. Contact our team to correct it.");
        }
        const isStudent = run.userId === user.id;
        if (outcome === "HELD") throw new ActionError("Record how the live defense went instead.");
        if (isStudent && outcome === "STUDENT_ABSENT") {
          throw new ActionError("Contact support if you could not come.");
        }
        if (!isStudent && !run.mentorAssignments.some((a) => a.id === call.mentorAssignmentId)) {
          throw new ActionError(NOT_YOURS);
        }
      }
      const tooEarly = reportBlocker(call, outcome, now);
      if (tooEarly) throw new ActionError(tooEarly);
      if (call === planned && heldByRefund(run, call)) {
        throw new ActionError(
          "Nobody could join this live defense, because a refund was being decided. Set a new time for it.",
        );
      }

      const by = { userId: user.id, at: now };
      await setOutcome(tx, call, outcome, by);
      let after = await loadDefense(tx, projectRunId);
      // A corrected report can mean that the one planned since is not needed, or not due.
      if (after.planned && (outcome === "HELD" || !after.left)) {
        await setOutcome(tx, after.planned, "CANCELLED", by);
        after = await loadDefense(tx, projectRunId);
      }
      if (!after.planned) {
        const days = await giveDaysBack(tx, run, { LATE_REVIEW: await lateNow(tx, run.id, now) }, {
          userId: user.id,
          kind: isStaff ? "ADMIN" : "USER",
        });
        await setMarkingDue(
          tx,
          run,
          run.mentorAssignments.length === 0
            ? null
            : outcome === "MENTOR_ABSENT"
              ? // Every day from now on is a day that the mentor is late.
                new Date(istDayStart(istDay(call.scheduledStartAt) + 1).getTime() - 1)
              : reviewDueAt(now),
          days,
          "Your mentor took longer than 3 days",
        );
      }
      await writeAudit(tx, {
        actorId: user.id,
        actorKind: isStaff ? "ADMIN" : "USER",
        organizationId: run.sellerOrganizationId,
        action: "project.defense.reported",
        entityType: "ProjectRun",
        entityId: run.id,
        changes: [{ field: "defenseOutcome", before: call.outcome, after: outcome }],
      });
      const what = `On record for the live defense of “${run.project.product.title}” on ${formatIstDateTime(call.scheduledStartAt)}: ${DEFENSE_OUTCOMES[outcome].toLowerCase()}.`;
      const title = outcome === "HELD" ? "Your live defense is on record" : "Your live defense did not take place";
      await notify(tx, [
        {
          userId: run.userId,
          kind: "project-change",
          category: "PROJECT",
          title,
          body: `${what} ${after.planned ? "" : `${reportNews(outcome, after)} `}If that isn't right, contact support.`,
          actionUrl: `/learn/projects/${run.id}`,
        },
        ...run.mentorAssignments
          .filter((a) => a.mentorProfile.userId !== user.id)
          .map((a) => ({
            userId: a.mentorProfile.userId,
            kind: "mentor-work" as const,
            category: "MENTOR" as const,
            title: outcome === "HELD" ? "Record how the live defense went" : "A live defense did not take place",
            body: `${what} ${outcome === "HELD" ? "Please record PASS or FAIL on the project page." : after.planned ? "" : after.left ? "Please set a new time." : "The student has no live defense left, so please give the final marking."} If that isn't right, contact our team.`,
            actionUrl: `/mentor/instances/${run.id}`,
          })),
      ]);
      if (!isStaff) {
        await notifyStaff(tx, {
          category: "MENTOR",
          title: "A live defense did not take place",
          body: `“${run.project.product.title}”: ${DEFENSE_OUTCOMES[outcome].toLowerCase()}, says ${run.userId === user.id ? "the student" : "the mentor"}. Check that a new time is set.`,
          actionUrl: "/admin/projects",
        });
      }
    }, DEFENSE_TX_OPTIONS);
    refresh(projectRunId);
    return { ok: true };
  });

/**
 * The mentor records how the defense went, with the reason, which the student reads. It completes a DEFENSE review and
 * earns its fee once, whichever way it went. A second one replaces the first.
 */
export const recordDefense = authActionClient
  .inputSchema(
    z.object({
      projectRunId: z.uuid(),
      callId: z.uuid(),
      decision: z.enum(["PASS", "FAIL"]),
      summary: z.string().trim().min(20).max(10000),
      minutesSpent: z.number().int().min(1).max(24 * 60).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, callId, decision, summary, minutesSpent } = parsedInput;
    const userId = ctx.session.user.id;
    await db.$transaction(async (tx) => {
      const { run, defense } = await lockDefense(tx, projectRunId, kickoffManagerWhere({ id: userId, isStaff: false }));
      const assignment = await requireMentorOfRun(tx, userId, run.id);
      const now = new Date();
      const call = [defense.planned, defense.undecided].find((c) => c?.id === callId);
      if (!call) throw new ActionError("This live defense is already decided or reported. Reload the page.");
      if (call.mentorAssignmentId !== assignment.id) throw new ActionError(NOT_YOURS);
      const tooEarly = reportBlocker(call, "HELD", now);
      if (tooEarly) throw new ActionError(tooEarly);
      if (call.outcome === null && heldByRefund(run, call)) {
        throw new ActionError(
          "Nobody could join this live defense, because a refund was being decided. Set a new time for it.",
        );
      }
      if (call.outcome === null) await setOutcome(tx, call, "HELD", { userId, at: now });

      const steps = await loadRunSteps(tx, run);
      // What the review is about goes in before it completes: a completed review is final.
      const review = await tx.projectReview.create({
        data: {
          projectRunId: run.id,
          kind: "DEFENSE",
          reviewerId: userId,
          mentorAssignmentId: assignment.id,
          liveSessionId: call.id,
          status: "IN_PROGRESS",
          supersedesReviewId: defense.verdict?.id,
          reviewedWork: {
            create: stepsToMark(steps).flatMap((s) => (s.latest ? [{ stepSubmissionId: s.latest.id }] : [])),
          },
        },
        select: { id: true },
      });
      await tx.projectReview.update({
        where: { id: review.id },
        data: { status: "COMPLETED", decision, summary, minutesSpent, completedAt: now },
      });
      await postMentorFee(tx, {
        review: { id: review.id, kind: "DEFENSE", projectRunId: run.id },
        assignment,
        projectTitle: run.project.product.title,
        createdById: userId,
      });
      const days = await giveDaysBack(tx, run, { LATE_REVIEW: await lateNow(tx, run.id, now) }, {
        userId,
        kind: "USER",
      });
      await setMarkingDue(tx, run, reviewDueAt(now), days, "Your mentor took longer than 3 days");
      const { left } = await loadDefense(tx, run.id);
      await notify(tx, {
        userId: run.userId,
        kind: "result",
        category: "PROJECT",
        title: decision === "PASS" ? "You passed your live defense" : "Live defense: not passed",
        body:
          decision === "PASS"
            ? `Your mentor gives the final marking of “${run.project.product.title}” next.`
            : `The reason is on the project page of “${run.project.product.title}”. ${left ? "You can repeat it once, and your mentor sets a new time." : "You have no live defense left, so your mentor gives the final marking next."}`,
        actionUrl: `/learn/projects/${run.id}`,
      });
    }, DEFENSE_TX_OPTIONS);
    refresh(projectRunId);
    return { ok: true };
  });

/** Staff allow one more defense when the included ones are used up. The platform pays the mentor for it. */
export const allowDefense = adminActionClient
  .inputSchema(
    z.object({
      projectRunId: z.uuid(),
      /** How many were allowed on top when staff decided, so two decisions at once allow one. */
      extraDefenses: z.number().int().min(0),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, extraDefenses } = parsedInput;
    const userId = ctx.session.user.id;
    await db.$transaction(async (tx) => {
      const { run, defense } = await lockDefense(tx, projectRunId, {});
      if (run.userId === userId) throw new ActionError("Someone else on the team has to decide about your own project.");
      if (run.extraDefenses !== extraDefenses) {
        throw new ActionError("Another live defense was allowed meanwhile. Reload the page.");
      }
      if (!defenseUsedUp(defense)) throw new ActionError("The student doesn't need another live defense now.");
      const now = new Date();
      const allowed = await tx.projectRun.updateMany({
        where: { id: run.id, status: run.status, extraDefenses },
        data: { extraDefenses: extraDefenses + 1 },
      });
      if (allowed.count !== 1) throw new ActionError(CHANGED);
      const days = await giveDaysBack(tx, run, { LATE_REVIEW: await lateNow(tx, run.id, now) }, {
        userId,
        kind: "ADMIN",
      });
      const dueAt = run.mentorAssignments.length > 0 ? reviewDueAt(now) : null;
      await setMarkingDue(tx, run, dueAt, days, "Your mentor took longer than 3 days");
      await writeAudit(tx, {
        actorId: userId,
        actorKind: "ADMIN",
        organizationId: run.sellerOrganizationId,
        action: "project.defense.allowed",
        entityType: "ProjectRun",
        entityId: run.id,
        changes: [{ field: "extraDefenses", before: String(extraDefenses), after: String(extraDefenses + 1) }],
      });
      await notify(tx, [
        {
          userId: run.userId,
          kind: "project-change",
          category: "PROJECT",
          title: "You have one more live defense",
          body: `Our team allowed one more for “${run.project.product.title}”. Your mentor sets the time.`,
          actionUrl: `/learn/projects/${run.id}`,
        },
        ...run.mentorAssignments.map((a) => ({
          userId: a.mentorProfile.userId,
          kind: "mentor-work" as const,
          category: "MENTOR" as const,
          title: "The student has one more live defense",
          body: `Our team allowed one more for “${run.project.product.title}”. Please set a time for it by ${formatIstDate(reviewDueAt(now))}.`,
          actionUrl: `/mentor/instances/${run.id}`,
        })),
      ]);
    }, DEFENSE_TX_OPTIONS);
    refresh(projectRunId);
    return { ok: true };
  });
