import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { MentorLevel, MentorStatus, ProjectTier } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import { loadMentorFeeSnapshot, MentorFeeRateMissingError } from "@/lib/commerce/mentor-fees";
import { formatIstDate } from "@/lib/ist";
import { addDays, giveDaysBack, lateNow } from "@/lib/learning/due-dates";
import {
  DAY_MS,
  isBeforeKickoff,
  MENTOR_VACANCY_REFUND_DAYS,
  OPEN_REVIEW_STATUSES,
  runStateSelect,
  UNFINISHED_RUN_STATUSES,
  vacancyIsOverdue,
  vacantSince,
} from "@/lib/learning/project-runs";
import { ActionError } from "@/lib/safe-action";
import type { MentorChangeReason } from "@/lib/validation/mentor";

type Tx = Prisma.TransactionClient;

/** Assignments that use a mentor's capacity: the ones on runs still in progress. */
export const ACTIVE_ASSIGNMENT_WHERE = {
  unassignedAt: null,
  projectInstance: { status: { in: UNFINISHED_RUN_STATUSES } },
} satisfies Prisma.MentorAssignmentWhereInput;

const LEVEL_RANK: Record<MentorLevel, number> = { ASSOCIATE: 0, SENIOR: 1, PRINCIPAL: 2 };

/** Why this mentor cannot take this run, in words for staff, or null. */
export function mentorBlocker(input: {
  mentor: { userId: string; status: MentorStatus; level: MentorLevel; maxActiveInstances: number };
  activeRuns: number;
  run: { userId: string; requestedMentorLevel: MentorLevel | null };
  /** Who gave the final marking under appeal. Someone else has to mark the work again. */
  appealedReviewerId?: string | null;
}): string | null {
  const { mentor, run } = input;
  if (mentor.status !== "ACTIVE") return "Mentor not available.";
  if (mentor.userId === run.userId) return "A mentor can't review their own project.";
  if (mentor.userId === input.appealedReviewerId) {
    return "This mentor gave the final marking that is under appeal.";
  }
  if (run.requestedMentorLevel && LEVEL_RANK[mentor.level] < LEVEL_RANK[run.requestedMentorLevel]) {
    return `The student paid for a ${run.requestedMentorLevel.toLowerCase()} mentor, and this mentor's level is ${mentor.level.toLowerCase()}.`;
  }
  if (input.activeRuns >= mentor.maxActiveInstances) return "Mentor is at capacity.";
  return null;
}

/**
 * Locks a mentor and counts the runs in their hands, so two assignments cannot both take the last
 * place. NO KEY, because posting a fee references the mentor and must not wait for this. Taken before
 * the run's lock, never after it.
 */
export async function lockMentor(tx: Tx, mentorProfileId: string) {
  await tx.$queryRaw`SELECT "id" FROM "mentor_profiles" WHERE "id" = ${mentorProfileId}::uuid FOR NO KEY UPDATE`;
  const mentor = await tx.mentorProfile.findUnique({
    where: { id: mentorProfileId },
    include: { _count: { select: { assignments: { where: ACTIVE_ASSIGNMENT_WHERE } } } },
  });
  if (!mentor) throw new ActionError("Mentor not available.");
  const { _count, ...profile } = mentor;
  return { profile, activeRuns: _count.assignments };
}

/** The fees agreed for this run are fixed now; a later rate change applies to later assignments. */
export async function createPrimaryAssignment(
  tx: Tx,
  input: {
    projectInstanceId: string;
    mentorProfileId: string;
    project: { tier: ProjectTier; defenseRequired: boolean };
    assignedById: string;
    kickoffUrl?: string | null;
  },
) {
  const fees = await loadMentorFeeSnapshot(tx, input.project).catch((err) => {
    if (err instanceof MentorFeeRateMissingError) {
      throw new ActionError(`${err.message}. Set it before assigning a mentor.`);
    }
    throw err;
  });
  return tx.mentorAssignment.create({
    data: {
      projectInstanceId: input.projectInstanceId,
      mentorProfileId: input.mentorProfileId,
      role: "PRIMARY",
      ...fees,
      assignedById: input.assignedById,
      kickoffUrl: input.kickoffUrl,
    },
  });
}

/**
 * The due date after a new mentor takes over: later by the days without one, and never earlier than
 * the full duration counted from a rescheduled kickoff.
 */
export function dueDateAfterReplacement(input: {
  dueAt: Date | null;
  vacancyDays: number;
  newKickoffAt: Date | null;
  durationWeeksMax: number;
}): Date | null {
  const candidates = [
    ...(input.dueAt ? [input.dueAt.getTime() + input.vacancyDays * DAY_MS] : []),
    ...(input.newKickoffAt
      ? [input.newKickoffAt.getTime() + input.durationWeeksMax * 7 * DAY_MS]
      : []),
  ];
  return candidates.length > 0 ? new Date(Math.max(...candidates)) : null;
}

/** What the learner can do while no mentor is assigned. `paid`: an order with money behind it. */
export function vacancyOptionText(input: {
  paid: boolean;
  beforeKickoff: boolean;
  since: Date;
  now: Date;
}): string {
  if (input.paid && input.beforeKickoff) {
    return "Your kickoff hasn't happened yet, so you can ask for a full refund at any time.";
  }
  if (vacancyIsOverdue(input.since, input.now)) {
    return input.paid
      ? "You can now ask for a full refund, or keep waiting for a new mentor."
      : "If you'd rather stop, contact support and we'll withdraw you from this project.";
  }
  const opensOn = formatIstDate(
    new Date(input.since.getTime() + MENTOR_VACANCY_REFUND_DAYS * DAY_MS),
  );
  return input.paid
    ? `If we don't find one by ${opensOn}, you can ask for a full refund.`
    : `If we don't find one by ${opensOn}, you can ask support to withdraw you from this project.`;
}

export const FORMER_MENTOR_TITLE = "You're no longer the mentor on a project";
export const FEES_STAY = "Your fees for the reviews you completed are not affected.";

/**
 * Takes a mentor off a run without a replacement: the vacancy starts now. Open reviews wait for the
 * next mentor with no reviewer and no target. Days their review was already late are given back here; the wait
 * from now on when someone takes over. The caller holds the run's lock. False when that mentor is not on the run.
 */
export async function startVacancy(
  tx: Tx,
  input: {
    projectInstanceId: string;
    mentorProfileId: string;
    reason: MentorChangeReason | "SUSPENDED";
    actorUserId: string;
    now: Date;
  },
): Promise<boolean> {
  const { projectInstanceId, mentorProfileId, now } = input;
  const wasPrimary = await tx.mentorAssignment.count({
    where: { projectInstanceId, mentorProfileId, role: "PRIMARY", unassignedAt: null },
  });
  const late = wasPrimary > 0 ? await lateNow(tx, projectInstanceId, now) : [];
  const closed = await tx.mentorAssignment.updateMany({
    where: { projectInstanceId, mentorProfileId, unassignedAt: null },
    data: { unassignedAt: now },
  });
  if (closed.count === 0) return false;
  await tx.projectReview.updateMany({
    where: {
      projectInstanceId,
      status: { in: OPEN_REVIEW_STATUSES },
      mentorAssignment: { mentorProfileId },
    },
    data: {
      status: "PENDING",
      reviewerId: null,
      mentorAssignmentId: null,
      turnaroundTargetAt: null,
    },
  });

  const run = await tx.projectInstance.findUniqueOrThrow({
    where: { id: projectInstanceId },
    select: {
      ...runStateSelect,
      id: true,
      userId: true,
      organizationId: true,
      dueAt: true,
      orderItem: { select: { totalMinor: true } },
      project: { select: { title: true } },
    },
  });
  const lateDays = await giveDaysBack(tx, run, { LATE_REVIEW: late }, {
    userId: input.actorUserId,
    kind: "ADMIN",
  });
  const dueAt = run.dueAt && addDays(run.dueAt, lateDays);
  if (wasPrimary > 0) {
    await tx.projectInstance.updateMany({
      where: { id: run.id, status: run.status },
      data: { dueAt, finalMarkingDueAt: null },
    });
  }
  const mentor = await tx.mentorProfile.findUniqueOrThrow({
    where: { id: mentorProfileId },
    select: { userId: true },
  });
  const options = vacancyOptionText({
    paid: (run.orderItem?.totalMinor ?? 0n) > 0n,
    beforeKickoff: isBeforeKickoff(run, now),
    since: now,
    now,
  });
  await tx.notification.createMany({
    data: [
      // Only a primary mentor leaves the learner without one.
      ...(vacantSince(run)
        ? [
            {
              userId: run.userId,
              category: "PROJECT" as const,
              title: "Your mentor is no longer available",
              body: `We're finding a new mentor for “${run.project.title}”. ${lateDays > 0 && dueAt ? `Your last review was late, so your project is now due on ${formatIstDate(dueAt)}. ` : ""}Your due date will move by the days you wait. ${options}`,
              actionUrl: `/learn/projects/${projectInstanceId}`,
            },
          ]
        : []),
      {
        userId: mentor.userId,
        category: "MENTOR",
        title: FORMER_MENTOR_TITLE,
        body: `You've been taken off “${run.project.title}”. ${FEES_STAY}`,
        actionUrl: "/mentor",
      },
    ],
  });
  await writeAudit(tx, {
    actorUserId: input.actorUserId,
    actorKind: "ADMIN",
    organizationId: run.organizationId,
    action: "project.mentor.unassigned",
    entityType: "ProjectInstance",
    entityId: projectInstanceId,
    changes: [
      { field: "mentorProfileId", before: mentorProfileId, after: null },
      { field: "reason", after: input.reason },
    ],
  });
  return true;
}
