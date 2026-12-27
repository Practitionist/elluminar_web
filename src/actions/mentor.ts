"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { emailMentorAnswer, mentorAnswerKey } from "@/lib/application-answers";
import { writeAudit } from "@/lib/audit";
import { isBlocked } from "@/lib/auth/closed-account";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { chatsChanged } from "@/lib/chat/sync";
import { tellClassChange } from "@/lib/class-changes";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { appealBeingMarked, loadVerdict } from "@/lib/learning/appeals";
import { kickoffCalls, loadCalls, planCall, plannedCall, setOutcome } from "@/lib/learning/calls";
import { callOffDefense, defenseUsedUp, loadDefense } from "@/lib/learning/defense";
import {
  addDays,
  giveDaysBack,
  giveMissedKickoffBack,
  giveWaitingBack,
  lateNow,
  recordTimeGiven,
  reviewDueAt,
  reviewsCanStart,
  waitSpan,
} from "@/lib/learning/due-dates";
import {
  KICKOFF_CANCELLED,
  KICKOFF_RESCHEDULED,
  dueDateShift,
  freeCallLeft,
  heldKickoffSelect,
  kickoffManagerWhere,
  kickoffMoveBlocker,
  MENTOR_KICKOFF_MAX_DAYS,
  newCallData,
  newKickoffBlocker,
  promisedKickoffAt,
  refundHeldKickoff,
} from "@/lib/learning/kickoff";
import {
  createPrimaryAssignment,
  dueDateAfterReplacement,
  FORMER_MENTOR_TITLE,
  lockMentor,
  mentorBlocker,
  paidForMore,
  startVacancy,
} from "@/lib/learning/mentor-assignments";
import {
  asSentence,
  FEES_STAY,
  mayDecide,
  MENTOR_DECISION_CODES,
  mentorDecisionNotice,
  MENTOR_LEVELS,
  MENTOR_LIMIT_MAX,
  MENTOR_REASON_MAX,
} from "@/lib/learning/mentor-decisions";
import {
  DAY_MS,
  dueDateAfterReopening,
  endRunWork,
  hasOpenRefund,
  isBeforeCall,
  isBeforeKickoff,
  isPastDue,
  isStartedRun,
  isUnfinishedRun,
  isWorkingMentor,
  lockRun,
  MENTOR_VACANCY_REFUND_DAYS,
  mentorMissedKickoff,
  OPEN_REVIEW_STATUSES,
  runStateSelect,
  UNFINISHED_RUN_STATUSES,
  vacancyDays,
  vacancyIsOverdue,
  vacantSince,
  WORKING_MENTOR_STATUSES,
} from "@/lib/learning/project-runs";
import { fundReopening, lockRunForExtraReview } from "@/lib/learning/reopen";
import {
  loadRunProgress,
  readyForFinalMarking,
  REVIEW_ROUND_GRANTED,
  stepsOutOfReviews,
} from "@/lib/learning/review-rounds";
import { optionalMeetingLinkSchema } from "@/lib/meeting-link";
import { notify } from "@/lib/notices";
import { sendChangeNow } from "@/lib/reminders";
import { ActionError, adminActionClient, authActionClient } from "@/lib/safe-action";
import { mentorChangeReasonSchema } from "@/lib/validation/mentor";

/** Changing a mentor writes the run, the assignment, its reviews, notices and the audit log. */
const MENTOR_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

const RUN_NOT_STARTED = "Only a project in progress can change mentor.";

export const applyAsMentor = authActionClient
  .inputSchema(
    z.object({
      headline: z.string().min(10).max(160),
      bio: z.string().min(30).max(4000),
      expertiseTags: z.array(z.string().min(1).max(30)).min(1).max(10),
      level: z.enum(["ASSOCIATE", "SENIOR", "PRINCIPAL"]).default("ASSOCIATE"),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const existing = await db.mentorProfile.findUnique({
      where: { userId: ctx.session.user.id },
    });
    if (existing) throw new ActionError("You already have a mentor profile.");

    await db.mentorProfile.create({
      data: {
        userId: ctx.session.user.id,
        headline: parsedInput.headline,
        bio: parsedInput.bio,
        expertiseTags: parsedInput.expertiseTags,
        level: parsedInput.level,
        status: "APPLIED",
      },
    });
    revalidatePath("/mentor");
    return { ok: true };
  });

/**
 * Staff decide on an application, pause or suspend a working mentor, or look at a refused one again
 * (`MENTOR_DECISIONS`), never about themselves. A paused mentor keeps their projects. A suspended one can do no more
 * reviews, so every run in their hands loses its mentor in the same transaction.
 */
export const vetMentor = adminActionClient
  .inputSchema(
    z
      .object({
        mentorProfileId: z.uuid(),
        decision: z.enum(MENTOR_DECISION_CODES),
        level: z.enum(MENTOR_LEVELS).optional(),
        /** What the mentor reads. A refusal always has one. */
        reason: z.string().trim().max(MENTOR_REASON_MAX).optional(),
      })
      .refine((v) => v.decision !== "REFUSED" || v.reason, "Say why, in words for the applicant."),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { decision } = parsedInput;
    const reason =
      parsedInput.reason && ["REFUSED", "SUSPENDED"].includes(decision) ? asSentence(parsedInput.reason) : null;
    const now = new Date();
    const actorId = ctx.session.user.id;
    await db.$transaction(async (tx) => {
      const profile = await tx.mentorProfile.findUnique({
        where: { id: parsedInput.mentorProfileId },
      });
      if (!profile) throw new ActionError("Mentor not found.");
      if (profile.userId === actorId) throw new ActionError("Somebody else on the team has to decide about you.");
      if (!mayDecide(profile.status, decision)) {
        throw new ActionError("That doesn't fit how things stand with this mentor. Reload the page.");
      }
      // With an approval only. Later it changes through `setMentorTerms`, which asks what students paid for.
      const applied = profile.status === "APPLIED" || profile.status === "IN_REVIEW";
      const level = (applied && decision === "ACTIVE" && parsedInput.level) || profile.level;
      // Holds the mentor's row, so no run can be assigned to them until this commits.
      const vetted = await tx.mentorProfile.updateMany({
        where: { id: profile.id, status: profile.status },
        data: {
          status: decision,
          level,
          decisionReason: reason,
          vettedById: actorId,
          vettedAt: now,
        },
      });
      if (vetted.count !== 1) {
        throw new ActionError("The mentor changed meanwhile. Reload and retry.");
      }
      await writeAudit(tx, {
        actorId,
        actorKind: "ADMIN",
        action: "mentor.vetted",
        entityType: "MentorProfile",
        entityId: profile.id,
        changes: [
          { field: "status", before: profile.status, after: decision },
          { field: "level", before: profile.level, after: level },
        ],
      });
      // An applicant doesn't look in every day, so the answer goes out by email too. Whoever works here already, or did, is
      // told in the app.
      const isAnswer = applied && (decision === "ACTIVE" || decision === "REFUSED");
      if (isAnswer) await emailMentorAnswer(tx, profile.id);
      await notify(tx, {
        userId: profile.userId,
        kind: applied || decision === "IN_REVIEW" ? "application" : "mentor-work",
        category: "MENTOR",
        ...mentorDecisionNotice(profile.status, decision, reason),
        actionUrl: "/mentor",
        dedupeKey: isAnswer ? mentorAnswerKey(profile.id, now) : undefined,
      });

      if (decision !== "SUSPENDED") return;
      const runs = await tx.mentorAssignment.findMany({
        where: {
          mentorProfileId: profile.id,
          unassignedAt: null,
          projectRun: { status: { in: UNFINISHED_RUN_STATUSES } },
        },
        orderBy: { projectRunId: "asc" },
        select: { projectRunId: true },
      });
      for (const { projectRunId } of runs) {
        await lockRun(tx, projectRunId);
        // A verdict may have finished the run while this waited for it.
        const run = await tx.projectRun.findUniqueOrThrow({
          where: { id: projectRunId },
          select: { status: true },
        });
        if (!isUnfinishedRun(run.status)) continue;
        await startVacancy(tx, {
          projectRunId,
          mentorProfileId: profile.id,
          reason: "SUSPENDED",
          actorId,
          now,
        });
      }
    }, MENTOR_TX_OPTIONS);
    chatsChanged({ all: true });
    revalidatePath("/admin/mentors");
    revalidatePath("/admin/projects");
    return { ok: true };
  });

/** Staff change a mentor's level and how many students they can have at once. Fees were agreed for each project and stay. */
export const setMentorTerms = adminActionClient
  .inputSchema(
    z.object({
      mentorProfileId: z.uuid(),
      level: z.enum(MENTOR_LEVELS),
      maxActiveRuns: z.number().int().min(1).max(MENTOR_LIMIT_MAX),
      /** What staff saw, so that two changes at once are not mixed. */
      seen: z.object({ level: z.enum(MENTOR_LEVELS), maxActiveRuns: z.number().int() }),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { mentorProfileId, level, maxActiveRuns, seen } = parsedInput;
    const actorId = ctx.session.user.id;
    await db.$transaction(async (tx) => {
      const { profile } = await lockMentor(tx, mentorProfileId);
      if (profile.userId === actorId) throw new ActionError("Somebody else on the team has to decide about you.");
      if (await paidForMore(tx, mentorProfileId, level)) {
        throw new ActionError(
          "A student of theirs paid for a mentor of a higher level. Give that project another mentor first.",
        );
      }
      const changed = await tx.mentorProfile.updateMany({
        where: { id: mentorProfileId, status: { in: WORKING_MENTOR_STATUSES }, ...seen },
        data: { level, maxActiveRuns },
      });
      if (changed.count !== 1) throw new ActionError("The mentor changed meanwhile. Reload and retry.");
      await writeAudit(tx, {
        actorId,
        actorKind: "ADMIN",
        action: "mentor.terms_changed",
        entityType: "MentorProfile",
        entityId: mentorProfileId,
        changes: [
          { field: "level", before: seen.level, after: level },
          { field: "maxActiveRuns", before: String(seen.maxActiveRuns), after: String(maxActiveRuns) },
        ].filter((change) => change.before !== change.after),
      });
    }, MENTOR_TX_OPTIONS);
    revalidatePath("/admin/mentors");
    revalidatePath("/admin/projects");
    return { ok: true };
  });

/**
 * Admin assigns a mentor and schedules kickoff. `mentorKickoffAt` is when the project starts: the full refund
 * is open until that time passes (`projectRefund`).
 */
export const assignMentorToRun = adminActionClient
  .inputSchema(
    z.object({
      projectRunId: z.uuid(),
      mentorProfileId: z.uuid(),
      kickoffAt: z.coerce.date(),
      /** The meeting link. Left out, the mentor adds it. */
      joinUrl: optionalMeetingLinkSchema,
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, mentorProfileId, kickoffAt } = parsedInput;
    const actorId = ctx.session.user.id;
    const now = new Date();
    if (kickoffAt <= now) throw new ActionError("Kickoff must be in the future.");

    await db.$transaction(async (tx) => {
      const { profile, activeRuns } = await lockMentor(tx, mentorProfileId);
      await lockRun(tx, projectRunId);
      const run = await tx.projectRun.findUnique({
        where: { id: projectRunId },
        include: { project: { include: { product: true } } },
      });
      if (!run || run.status !== "PENDING_KICKOFF") {
        throw new ActionError("Instance not found or already kicked off.");
      }
      const blocked = mentorBlocker({ mentor: profile, activeRuns, run });
      if (blocked) throw new ActionError(blocked);
      // Refund approval takes the same lock: a refund that is open or being processed must settle
      // before the mentor starts work.
      if (await hasOpenRefund(tx, run.orderItemId)) {
        throw new ActionError(
          "The student has a refund open for this project. It must be decided before kickoff.",
        );
      }
      const kicked = await tx.projectRun.updateMany({
        where: { id: run.id, status: "PENDING_KICKOFF" },
        data: {
          status: "IN_PROGRESS",
          mentorKickoffAt: kickoffAt,
          startedAt: now,
          dueAt: new Date(kickoffAt.getTime() + run.project.durationWeeksMax * 7 * DAY_MS),
        },
      });
      if (kicked.count !== 1) throw new ActionError("Instance not found or already kicked off.");
      const joinUrl = parsedInput.joinUrl || null;
      const { id } = await createPrimaryAssignment(tx, {
        projectRunId: run.id,
        mentorProfileId: profile.id,
        project: run.project,
        assignedById: actorId,
        kickoffUrl: joinUrl,
      });
      await planCall(
        tx,
        run,
        "KICKOFF",
        await loadCalls(tx, run.id, "KICKOFF"),
        { startsAt: kickoffAt, host: { id, joinUrl, mentorProfile: profile } },
        { userId: actorId, at: now },
      );
      await writeAudit(tx, {
        actorId,
        actorKind: "ADMIN",
        organizationId: run.sellerOrganizationId,
        action: "project.mentor.assigned",
        entityType: "ProjectRun",
        entityId: run.id,
        changes: [
          { field: "mentorProfileId", before: null, after: profile.id },
          { field: "status", before: "PENDING_KICKOFF", after: "IN_PROGRESS" },
          { field: "mentorKickoffAt", before: null, after: kickoffAt.toISOString() },
        ],
      });
      await notify(tx, [
        {
          userId: run.userId,
          kind: "project-change",
          category: "PROJECT",
          title: "Your mentor is assigned 🚀",
          body: `Kickoff for “${run.project.product.title}” is ${formatIstDateTime(kickoffAt)}.${run.orderItemId ? " You can ask for a full refund until then." : ""}`,
          actionUrl: `/learn/projects/${run.id}`,
        },
        {
          userId: profile.userId,
          kind: "mentor-work",
          category: "MENTOR",
          title: "New project assignment",
          body: `You're the primary mentor for “${run.project.product.title}”. The kickoff is ${formatIstDateTime(kickoffAt)}.${parsedInput.joinUrl ? "" : " Add a meeting link for it."}`,
          actionUrl: `/mentor/instances/${run.id}`,
        },
      ]);
    }, MENTOR_TX_OPTIONS);
    chatsChanged({ projectRunId: parsedInput.projectRunId });

    revalidatePath("/admin/projects");
    return { ok: true };
  });

/** Staff take a mentor off a run before a replacement is found. The learner's wait counts from now. */
export const markMentorUnavailable = adminActionClient
  .inputSchema(z.object({ projectRunId: z.uuid(), reason: mentorChangeReasonSchema }))
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, reason } = parsedInput;
    await db.$transaction(async (tx) => {
      await lockRun(tx, projectRunId);
      const current = await tx.mentorAssignment.findFirst({
        where: { projectRunId, role: "PRIMARY", unassignedAt: null },
        select: { mentorProfileId: true, projectRun: { select: { status: true } } },
      });
      if (!current) throw new ActionError("This project has no mentor to take off.");
      if (!isStartedRun(current.projectRun.status)) throw new ActionError(RUN_NOT_STARTED);
      const started = await startVacancy(tx, {
        projectRunId,
        mentorProfileId: current.mentorProfileId,
        reason,
        actorId: ctx.session.user.id,
        now: new Date(),
      });
      if (!started) throw new ActionError("This project has no mentor to take off.");
    }, MENTOR_TX_OPTIONS);
    chatsChanged({ projectRunId: parsedInput.projectRunId });
    revalidatePath("/admin/projects");
    return { ok: true };
  });

/**
 * Staff put a new mentor on a run in progress, in place of the current one or after a vacancy. The
 * old assignment, its completed reviews and the fees they paid stay as they are; open reviews move to
 * the new mentor with 3 fresh days, and the due date moves by the days without a mentor and the days the
 * last one's review was late.
 */
export const replaceMentor = adminActionClient
  .inputSchema(
    z.object({
      projectRunId: z.uuid(),
      mentorProfileId: z.uuid(),
      /** Why the current mentor leaves. A mentor taken off earlier has theirs on record. */
      reason: mentorChangeReasonSchema.optional(),
      /** Only while the kickoff has not been held. Required once its time has passed. */
      kickoffAt: z.coerce.date().optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, reason } = parsedInput;
    const actorId = ctx.session.user.id;
    const now = new Date();
    if (parsedInput.kickoffAt && parsedInput.kickoffAt <= now) {
      throw new ActionError("Kickoff must be in the future.");
    }

    await db.$transaction(async (tx) => {
      const { profile, activeRuns } = await lockMentor(tx, parsedInput.mentorProfileId);
      await lockRun(tx, projectRunId);
      const run = await tx.projectRun.findUnique({
        where: { id: projectRunId },
        include: {
          project: { include: { product: true } },
          mentorAssignments: {
            orderBy: { assignedAt: "desc" },
            include: { mentorProfile: { select: { userId: true } } },
          },
        },
      });
      if (!run || !isStartedRun(run.status)) throw new ActionError(RUN_NOT_STARTED);
      const primary = run.mentorAssignments.filter((a) => a.role === "PRIMARY");
      const current = primary.find((a) => a.unassignedAt === null);
      if (current?.mentorProfileId === profile.id) {
        throw new ActionError("That mentor is already on this project.");
      }
      if (current && !reason) throw new ActionError("Say why the current mentor leaves.");
      const appeal = await appealBeingMarked(tx, run.id);
      const blocked = mentorBlocker({
        mentor: profile,
        activeRuns,
        run,
        appealedReviewerId: appeal?.firstReviewerId,
      });
      if (blocked) throw new ActionError(blocked);
      if (await hasOpenRefund(tx, run.orderItemId)) {
        throw new ActionError(
          "The student has a refund open for this project. It must be decided before a new mentor is assigned.",
        );
      }

      const since = vacantSince(run) ?? now;
      // A cancelled kickoff has no time, and was not held. One the last mentor missed is still owed.
      const kickoffNotHeld = mentorMissedKickoff(run) || isBeforeCall(run, now);
      // The student's one free new call can be with the new mentor.
      if (!kickoffNotHeld && !freeCallLeft(run) && parsedInput.kickoffAt) {
        throw new ActionError("The kickoff has already been held, so it can't be rescheduled.");
      }
      const calls = await kickoffCalls(tx, run);
      const promised = parsedInput.kickoffAt ? promisedKickoffAt(run, calls) : null;
      if (parsedInput.kickoffAt) {
        const tooEarly = newKickoffBlocker(parsedInput.kickoffAt, promised, now);
        if (tooEarly) throw new ActionError(tooEarly);
      }
      if (run.mentorKickoffAt && kickoffNotHeld && !parsedInput.kickoffAt && run.mentorKickoffAt <= now) {
        throw new ActionError("The kickoff was missed. Choose a new kickoff time.");
      }
      const newKickoffAt = parsedInput.kickoffAt ?? null;
      const days = vacancyDays(since, now);
      const shift = newKickoffAt ? dueDateShift(run, newKickoffAt, promised, now) : null;
      // The same day can be lost in more than one way; it is given back once.
      const daysBack = await giveDaysBack(
        tx,
        run,
        {
          NO_MENTOR: [waitSpan(since, days)],
          MISSED_KICKOFF: promised && shift ? [waitSpan(promised, shift.vacancyDays)] : [],
          LATE_REVIEW: current ? await lateNow(tx, run.id, now) : [],
        },
        { userId: actorId, kind: "ADMIN" },
      );
      const dueAt = dueDateAfterReplacement({
        dueAt: run.dueAt,
        vacancyDays: daysBack,
        newKickoffAt: shift?.newKickoffAt ?? null,
        durationWeeksMax: run.project.durationWeeksMax,
      });

      if (current) {
        const closed = await tx.mentorAssignment.updateMany({
          where: { id: current.id, unassignedAt: null },
          data: { unassignedAt: now },
        });
        if (closed.count !== 1)
          throw new ActionError("The mentor changed meanwhile. Reload and retry.");
      }
      const assignment = await createPrimaryAssignment(tx, {
        projectRunId: run.id,
        mentorProfileId: profile.id,
        project: run.project,
        assignedById: actorId,
      });
      // Work that waits for a kickoff can only be reviewed after it.
      const reviewsDueAt = reviewDueAt(
        reviewsCanStart(
          newKickoffAt ? { ...run, mentorKickoffAt: newKickoffAt, ...newCallData(run) } : run,
          now,
        ),
      );
      const moved = await tx.projectReview.updateMany({
        where: {
          projectRunId: run.id,
          status: { in: OPEN_REVIEW_STATUSES },
          kind: { not: "AI_FIRST_PASS" },
        },
        data: {
          status: "PENDING",
          reviewerId: profile.userId,
          mentorAssignmentId: assignment.id,
          dueAt: reviewsDueAt,
        },
      });
      const defenseOff = await callOffDefense(tx, run.id, { userId: actorId, at: now });
      const { steps } = await loadRunProgress(tx, run);
      const defenseLeft = (await loadDefense(tx, run.id)).left;
      const finalMarkingOwed =
        appeal !== null || (moved.count === 0 && readyForFinalMarking(steps));
      const updated = await tx.projectRun.updateMany({
        where: { id: run.id, status: run.status },
        data: {
          dueAt,
          finalMarkingDueAt: finalMarkingOwed ? reviewsDueAt : null,
          ...(newKickoffAt ? { mentorKickoffAt: newKickoffAt, ...newCallData(run) } : {}),
        },
      });
      if (updated.count !== 1)
        throw new ActionError("The project changed meanwhile. Reload and retry.");

      // Also at the time that was set already: a call is with one mentor.
      const kickoffAhead = newKickoffAt ?? (kickoffNotHeld ? run.mentorKickoffAt : null);
      if (kickoffAhead) {
        const host = { id: assignment.id, joinUrl: null, mentorProfile: profile };
        await planCall(tx, run, "KICKOFF", calls, { startsAt: kickoffAhead, host }, { userId: actorId, at: now });
      }
      // Someone taken off earlier was told then.
      const former = current ?? primary[0];
      const learnerNotes = [
        `A new mentor has taken over “${run.project.product.title}”.`,
        ...(newKickoffAt ? [`Your kickoff is ${formatIstDateTime(newKickoffAt)}.`] : []),
        ...(defenseOff ? [defenseOff.trim()] : []),
        ...(dueAt && dueAt.getTime() !== run.dueAt?.getTime()
          ? [`Your new due date is ${formatIstDate(dueAt)}, because of the time you waited.`]
          : []),
      ];
      await notify(tx, [
        {
          userId: run.userId,
          kind: "project-change",
          category: "PROJECT",
          title: "You have a new mentor",
          body: learnerNotes.join(" "),
          actionUrl: `/learn/projects/${run.id}`,
        },
        {
          userId: profile.userId,
          kind: "mentor-work",
          category: "MENTOR",
          title: "New project assignment",
          body: `You're now the primary mentor for “${run.project.product.title}”.${moved.count > 0 ? ` Submissions waiting for your review: ${moved.count}. Please review by ${formatIstDate(reviewsDueAt)}.` : ""}${finalMarkingOwed ? ` It waits for ${defenseLeft ? "the live defense. Please set a time for it" : "the final marking. Please give it"} by ${formatIstDate(reviewsDueAt)}.` : ""}${kickoffAhead ? ` The kickoff is ${formatIstDateTime(kickoffAhead)}. Add a meeting link for it.` : ""}`,
          actionUrl: `/mentor/instances/${run.id}`,
        },
        ...(current
          ? [
              {
                userId: current.mentorProfile.userId,
                kind: "mentor-work" as const,
                category: "MENTOR" as const,
                title: FORMER_MENTOR_TITLE,
                body: `“${run.project.product.title}” has moved to another mentor. ${FEES_STAY}`,
                actionUrl: "/mentor",
              },
            ]
          : []),
      ]);
      await writeAudit(tx, {
        actorId,
        actorKind: "ADMIN",
        organizationId: run.sellerOrganizationId,
        action: "project.mentor.replaced",
        entityType: "ProjectRun",
        entityId: run.id,
        changes: [
          { field: "mentorProfileId", before: former?.mentorProfileId ?? null, after: profile.id },
          ...(current ? [{ field: "reason", after: reason }] : []),
          { field: "daysWithoutMentor", after: String(days) },
          {
            field: "dueAt",
            before: run.dueAt?.toISOString() ?? null,
            after: dueAt?.toISOString() ?? null,
          },
          ...(newKickoffAt
            ? [
                {
                  field: "mentorKickoffAt",
                  before: run.mentorKickoffAt?.toISOString() ?? null,
                  after: newKickoffAt.toISOString(),
                },
              ]
            : []),
        ],
      });
    }, MENTOR_TX_OPTIONS);
    chatsChanged({ projectRunId: parsedInput.projectRunId });

    revalidatePath("/admin/projects");
    return { ok: true };
  });

/** What moving or cancelling a kickoff reads. Take the run's lock first. */
async function runAwaitingKickoff(
  tx: Prisma.TransactionClient,
  projectRunId: string,
  user: { id: string; isStaff: boolean },
) {
  await lockRun(tx, projectRunId);
  const run = await tx.projectRun.findFirst({
    where: { id: projectRunId, ...kickoffManagerWhere(user) },
    include: {
      project: { select: { product: { select: { title: true } }, durationWeeksMax: true } },
      ...heldKickoffSelect,
      mentorAssignments: {
        orderBy: { assignedAt: "desc" },
        select: {
          id: true,
          role: true,
          unassignedAt: true,
          kickoffUrl: true,
          mentorProfile: { select: { userId: true } },
        },
      },
    },
  });
  if (!run || !isStartedRun(run.status)) {
    throw new ActionError("Only a project in progress has a kickoff to change.");
  }
  if (await hasOpenRefund(tx, run.orderItemId)) {
    throw new ActionError("The student has a refund open for this project. Decide it first.");
  }
  const primary = run.mentorAssignments.filter((a) => a.role === "PRIMARY");
  const current = primary.find((a) => !a.unassignedAt);
  return {
    run,
    calls: await kickoffCalls(tx, run),
    paid: (run.orderItem?.totalMinor ?? 0n) > 0n,
    mentorUserId: current?.mentorProfile.userId,
    // Without a mentor the call stays with the last one until another takes over.
    host: current ?? primary[0],
  };
}

function kickoffNotices(
  run: { id: string; userId: string },
  mentorUserId: string | undefined,
  title: string,
  learnerBody: string,
  mentorBody: string,
) {
  return [
    {
      userId: run.userId,
      category: "PROJECT" as const,
      title,
      body: learnerBody,
      actionUrl: `/learn/projects/${run.id}`,
    },
    ...(mentorUserId
      ? [
          {
            userId: mentorUserId,
            category: "MENTOR" as const,
            title,
            body: mentorBody,
            actionUrl: `/mentor/instances/${run.id}`,
          },
        ]
      : []),
  ];
}

/**
 * Staff or the assigned mentor move a kickoff that has not been held, or set one again after a
 * cancellation or a missed one (`kickoffMoveBlocker`). A mentor cannot set one very far ahead.
 */
export const rescheduleKickoff = authActionClient
  .inputSchema(z.object({ projectRunId: z.uuid(), kickoffAt: z.coerce.date() }))
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId, kickoffAt } = parsedInput;
    const actorId = ctx.session.user.id;
    const isStaff = isPlatformAdmin(ctx.session.user.role);
    const change = await db.$transaction(async (tx) => {
      const { run, calls, paid, mentorUserId, host } = await runAwaitingKickoff(tx, projectRunId, {
        id: actorId,
        isStaff,
      });
      const now = new Date();
      const notNow = kickoffMoveBlocker(
        run,
        {
          isStaff,
          heldByRefund: refundHeldKickoff(run, run.orderItem?.refunds ?? [], run.projectReviews),
        },
        now,
      );
      if (notNow) throw new ActionError(notNow);
      if (!isStaff && kickoffAt.getTime() > now.getTime() + MENTOR_KICKOFF_MAX_DAYS * DAY_MS) {
        throw new ActionError(
          `Choose a time in the next ${MENTOR_KICKOFF_MAX_DAYS} days, or ask our team to set a later one.`,
        );
      }
      const promised = promisedKickoffAt(run, calls);
      const blocked = newKickoffBlocker(kickoffAt, promised, now);
      if (blocked) throw new ActionError(blocked);
      if (run.mentorKickoffAt?.getTime() === kickoffAt.getTime()) {
        throw new ActionError("That is already the kickoff time.");
      }
      const missed = mentorMissedKickoff(run);
      const shift = dueDateShift(run, kickoffAt, promised, now);
      const dueAt = dueDateAfterReplacement({
        dueAt: run.dueAt,
        newKickoffAt: shift.newKickoffAt,
        // Work is closed until the new time, unless this is a free call in a project that has started.
        vacancyDays: missed || shift.newKickoffAt
          ? await giveMissedKickoffBack(
              tx,
              run,
              missed ? promised : null,
              kickoffAt,
              { userId: actorId, kind: isStaff ? "ADMIN" : "USER" },
              now,
            )
          : 0,
        durationWeeksMax: run.project.durationWeeksMax,
      });
      const moved = await tx.projectRun.updateMany({
        where: {
          id: run.id,
          status: run.status,
          mentorKickoffAt: run.mentorKickoffAt,
          kickoffOutcome: run.kickoffOutcome,
        },
        data: { mentorKickoffAt: kickoffAt, dueAt, ...newCallData(run) },
      });
      if (moved.count !== 1) {
        throw new ActionError("The project changed meanwhile. Reload and retry.");
      }
      if (host) {
        await planCall(
          tx,
          run,
          "KICKOFF",
          calls,
          { startsAt: kickoffAt, host: { ...host, joinUrl: host.kickoffUrl } },
          { userId: actorId, at: now },
        );
      }
      const news = `Kickoff for “${run.project.product.title}” is now ${formatIstDateTime(kickoffAt)}.`;
      const dueMoved = dueAt?.getTime() !== run.dueAt?.getTime();
      const rights = missed
        ? `${paid ? " You can ask for a full refund until it has been held." : ""}${dueAt && dueMoved ? ` Your new due date is ${formatIstDate(dueAt)}.` : ""}`
        : run.kickoffOutcome === "STUDENT_ABSENT" || run.studentMissedKickoffAt
          ? ` This is your one free new call. Your due date${paid ? " and your refund" : ""} stay as they were.`
          : paid
            ? " You can ask for a full refund until then."
            : "";
      // Whoever would come at the old time must hear of it before that.
      const first = run.mentorKickoffAt && run.mentorKickoffAt > now && run.mentorKickoffAt < kickoffAt ? run.mentorKickoffAt : kickoffAt;
      const told = await tellClassChange(tx, { id: run.id, startsAt: first }, kickoffNotices(
        run,
        // Whoever moved it knows.
        mentorUserId === actorId ? undefined : mentorUserId,
        "Kickoff rescheduled",
        `${news}${rights}`,
        news,
      ));
      await writeAudit(tx, {
        actorId,
        actorKind: isStaff ? "ADMIN" : "USER",
        organizationId: run.sellerOrganizationId,
        action: KICKOFF_RESCHEDULED,
        entityType: "ProjectRun",
        entityId: run.id,
        changes: [
          {
            field: "mentorKickoffAt",
            before: run.mentorKickoffAt?.toISOString() ?? null,
            after: kickoffAt.toISOString(),
          },
          ...(run.kickoffOutcome
            ? [{ field: "kickoffOutcome", before: run.kickoffOutcome, after: null }]
            : []),
          ...(dueMoved
            ? [
                {
                  field: "dueAt",
                  before: run.dueAt?.toISOString() ?? null,
                  after: dueAt?.toISOString() ?? null,
                },
              ]
            : []),
        ],
      });
      return told;
    }, MENTOR_TX_OPTIONS);
    sendChangeNow(change);
    revalidatePath("/admin/projects");
    revalidatePath(`/learn/projects/${projectRunId}`);
    revalidatePath(`/mentor/instances/${projectRunId}`);
    return { ok: true };
  });

/**
 * Staff call off a kickoff that has not been held. Until a new time is set the project stays closed
 * to work and the learner's refund stays open, unless it was a free new call in a project that has started.
 */
export const cancelKickoff = adminActionClient
  .inputSchema(
    z.object({
      projectRunId: z.uuid(),
      /** The time staff saw, so a request that arrives late does not cancel the one set since. */
      kickoffAt: z.coerce.date(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId } = parsedInput;
    const change = await db.$transaction(async (tx) => {
      const { run, calls, paid, mentorUserId } = await runAwaitingKickoff(tx, projectRunId, {
        id: ctx.session.user.id,
        isStaff: true,
      });
      const cancelledAt = run.mentorKickoffAt;
      if (!cancelledAt) {
        throw new ActionError("This project has no kickoff to cancel.");
      }
      if (cancelledAt.getTime() !== parsedInput.kickoffAt.getTime()) {
        throw new ActionError("The kickoff has another time now. Reload the page.");
      }
      const now = new Date();
      if (cancelledAt <= now) {
        throw new ActionError("The kickoff time has passed, so it can't be cancelled.");
      }
      const cancelled = await tx.projectRun.updateMany({
        where: { id: run.id, status: run.status, mentorKickoffAt: cancelledAt },
        data: { mentorKickoffAt: null },
      });
      if (cancelled.count !== 1) {
        throw new ActionError("The project changed meanwhile. Reload and retry.");
      }
      const planned = plannedCall(calls);
      if (planned) await setOutcome(tx, planned, "CANCELLED", { userId: ctx.session.user.id, at: now });
      const news = `The kickoff for “${run.project.product.title}” on ${formatIstDateTime(cancelledAt)} is cancelled.`;
      const told = await tellClassChange(tx, { id: run.id, startsAt: cancelledAt }, kickoffNotices(
        run,
        mentorUserId,
        "Kickoff cancelled",
        `${news} We'll send you a new time.${paid && isBeforeKickoff(run, now) ? " You can ask for a full refund until the new kickoff." : ""}`,
        news,
      ));
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: run.sellerOrganizationId,
        action: KICKOFF_CANCELLED,
        entityType: "ProjectRun",
        entityId: run.id,
        changes: [{ field: "mentorKickoffAt", before: cancelledAt.toISOString(), after: null }],
      });
      return told;
    }, MENTOR_TX_OPTIONS);
    sendChangeNow(change);
    revalidatePath("/admin/projects");
    revalidatePath(`/learn/projects/${projectRunId}`);
    return { ok: true };
  });

/**
 * Staff end a run that has waited too long for a mentor and has nothing to refund (a licence, a
 * programme, a staff grant, a line discounted to zero). A paid run is refunded instead.
 */
export const withdrawRun = adminActionClient
  .inputSchema(z.object({ projectRunId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId } = parsedInput;
    const now = new Date();
    await db.$transaction(async (tx) => {
      await lockRun(tx, projectRunId);
      const run = await tx.projectRun.findUnique({
        where: { id: projectRunId },
        select: {
          ...runStateSelect,
          id: true,
          userId: true,
          sellerOrganizationId: true,
          orderItem: { select: { totalMinor: true } },
          project: { select: { product: { select: { title: true } } } },
        },
      });
      if (!run || !isStartedRun(run.status)) {
        throw new ActionError("Only a project in progress can be withdrawn.");
      }
      if (run.orderItem && run.orderItem.totalMinor > 0n) {
        throw new ActionError(
          "The student bought this project. Refund it instead of withdrawing it: find the order on the Orders page.",
        );
      }
      if (!vacancyIsOverdue(vacantSince(run), now)) {
        throw new ActionError(
          `A project can be withdrawn only after ${MENTOR_VACANCY_REFUND_DAYS} days without a mentor.`,
        );
      }
      const withdrawn = await tx.projectRun.updateMany({
        where: { id: run.id, status: run.status },
        data: { status: "WITHDRAWN" },
      });
      if (withdrawn.count !== 1) {
        throw new ActionError("The project changed meanwhile. Reload and retry.");
      }
      await endRunWork(tx, [run.id], now);
      await notify(tx, {
        userId: run.userId,
        kind: "project-change",
        category: "PROJECT",
        title: "Your project has been withdrawn",
        body: `“${run.project.product.title}” was withdrawn because we couldn't find a new mentor. Your other courses and projects are not affected.`,
        actionUrl: `/learn/projects/${run.id}`,
      });
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: run.sellerOrganizationId,
        action: "project.withdrawn",
        entityType: "ProjectRun",
        entityId: run.id,
        changes: [
          { field: "status", before: run.status, after: "WITHDRAWN" },
          { field: "reason", after: "NO_MENTOR" },
        ],
      });
    }, MENTOR_TX_OPTIONS);
    chatsChanged({ projectRunId: parsedInput.projectRunId });
    revalidatePath("/admin/projects");
    return { ok: true };
  });

/**
 * Staff allow one more paid review than the project includes: for a step whose reviews are used up, or
 * for another final marking after a FAIL, which puts the run back in progress. The platform pays the
 * mentor for it, so it is a decision a person makes and the audit log keeps.
 */
export const grantReviewRound = adminActionClient
  .inputSchema(
    z.object({
      projectRunId: z.uuid(),
      /** How many were allowed on top when staff decided, so two decisions at once allow one. */
      extraReviews: z.number().int().min(0),
      /** Whether staff saw a project that did not pass, and so decided to open it again. */
      reopen: z.boolean(),
      /** After a FAIL: open the run without its mentor, so staff can assign another (`replaceMentor`). */
      findNewMentor: z.boolean().default(false),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { projectRunId } = parsedInput;
    const actorId = ctx.session.user.id;
    const now = new Date();
    await db.$transaction(async (tx) => {
      const { run, mentor } = await lockRunForExtraReview(tx, projectRunId);
      const failed = run?.status === "FAILED";
      if (!run || !(failed || isStartedRun(run.status))) {
        throw new ActionError(
          "Only a project in progress, or one that did not pass, can get another review.",
        );
      }
      if (run.extraReviews !== parsedInput.extraReviews) {
        throw new ActionError("Another review was allowed meanwhile. Reload the page.");
      }
      if (failed !== parsedInput.reopen) {
        throw new ActionError(
          failed
            ? "The mentor gave the final marking meanwhile, and the project did not pass. Reload the page and decide again."
            : "This project was opened again meanwhile. Reload the page.",
        );
      }
      if (await hasOpenRefund(tx, run.orderItemId)) {
        throw new ActionError("The student has a refund open for this project. Decide it first.");
      }
      const verdict = await loadVerdict(tx, run.id);
      if (verdict?.appeal?.status === "OPEN") {
        throw new ActionError("The student has appealed this final marking. Decide the appeal first.");
      }
      if (verdict?.appeal?.status === "ACCEPTED" && !failed) {
        throw new ActionError("This project is being marked again after an appeal.");
      }
      const { steps, plan } = await loadRunProgress(tx, run);
      // Without another defense the new marking could only be a FAIL. One that was passed still counts.
      const moreDefense = failed && defenseUsedUp(await loadDefense(tx, run.id));
      if (failed) {
        await fundReopening(tx, run, now);
        // A finished run takes no place, so opening it again needs a free one, as an assignment does.
        if (
          mentor &&
          isWorkingMentor(mentor.profile.status) &&
          !isBlocked(mentor.profile.user) &&
          !parsedInput.findNewMentor &&
          mentor.activeRuns >= mentor.profile.maxActiveRuns
        ) {
          throw new ActionError(
            `This project's mentor is full (${mentor.activeRuns} of ${mentor.profile.maxActiveRuns} projects). Choose “Allow, with another mentor” and then assign one, or try again when they have a free place.`,
          );
        }
      } else if (stepsOutOfReviews(steps, plan).length === 0) {
        throw new ActionError("No step is waiting for another review.");
      }

      const pastDue = !failed && isPastDue(run.dueAt, now);
      // Days the student already waited come first, so they are not given again on top of these 14.
      const waited = pastDue
        ? await giveWaitingBack(tx, run, { userId: actorId, kind: "ADMIN" }, now)
        : 0;
      const owedDueAt = run.dueAt && addDays(run.dueAt, waited);
      const reopenedDueAt = dueDateAfterReopening({ ...run, dueAt: owedDueAt }, now);
      const allowed = await tx.projectRun.updateMany({
        where: { id: run.id, status: run.status, extraReviews: run.extraReviews },
        data: {
          extraReviews: run.extraReviews + 1,
          ...(moreDefense ? { extraDefenses: run.extraDefenses + 1 } : {}),
          ...(failed
            ? {
                status: "CHANGES_REQUESTED",
                completedAt: null,
                finalScoreBps: null,
              }
            : {}),
          // More work with no time for it would be no help.
          ...(failed || pastDue ? { dueAt: reopenedDueAt } : {}),
        },
      });
      if (allowed.count !== 1) {
        throw new ActionError("The project changed meanwhile. Reload and retry.");
      }
      if (owedDueAt && (failed || pastDue)) {
        await recordTimeGiven(tx, {
          projectRunId: run.id,
          reason: "EXTRA_REVIEW",
          from: owedDueAt,
          to: reopenedDueAt,
          givenById: actorId,
        });
      }
      if (failed) {
        // The work did not pass, so it has to be handed in again before it can be marked again.
        await tx.stepSubmission.updateMany({
          where: {
            id: { in: steps.flatMap((s) => (s.isReviewCheckpoint && s.latest ? [s.latest.id] : [])) },
          },
          data: { status: "CHANGES_REQUESTED" },
        });
        // Neither a suspended nor a blocked mentor can work, so the project waits for another.
        const suspended = !mentor || !isWorkingMentor(mentor.profile.status) || isBlocked(mentor.profile.user);
        if (mentor && (suspended || parsedInput.findNewMentor)) {
          await startVacancy(tx, {
            projectRunId,
            mentorProfileId: mentor.profile.id,
            reason: suspended ? "SUSPENDED" : "OTHER",
            actorId,
            now,
          });
        }
      }
      await writeAudit(tx, {
        actorId,
        actorKind: "ADMIN",
        organizationId: run.sellerOrganizationId,
        action: REVIEW_ROUND_GRANTED,
        entityType: "ProjectRun",
        entityId: run.id,
        changes: [
          {
            field: "reviewsAllowed",
            before: String(plan.allowed),
            after: String(plan.allowed + 1),
          },
          ...(moreDefense
            ? [
                {
                  field: "extraDefenses",
                  before: String(run.extraDefenses),
                  after: String(run.extraDefenses + 1),
                },
              ]
            : []),
          ...(failed ? [{ field: "status", before: run.status, after: "CHANGES_REQUESTED" }] : []),
          ...(failed || pastDue
            ? [
                {
                  field: "dueAt",
                  before: run.dueAt?.toISOString() ?? null,
                  after: reopenedDueAt.toISOString(),
                },
              ]
            : []),
        ],
      });
      await notify(tx, {
        userId: run.userId,
        kind: "project-change",
        category: "PROJECT",
        title: "You have one more mentor review",
        body: failed
          ? `“${run.project.product.title}” is open again. Fix the work, hand in the steps your mentor reviews, and your mentor will ${moreDefense ? "hold one more live defense and then " : ""}mark it once more. It is now due on ${formatIstDate(reopenedDueAt)}.`
          : `You can hand in a step of “${run.project.product.title}” for one more review.${pastDue ? ` It is now due on ${formatIstDate(reopenedDueAt)}.` : ""}`,
        actionUrl: `/learn/projects/${projectRunId}`,
      });
    }, MENTOR_TX_OPTIONS);
    chatsChanged({ projectRunId: parsedInput.projectRunId });
    revalidatePath("/admin/projects");
    revalidatePath(`/learn/projects/${projectRunId}`);
    return { ok: true };
  });
