import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { MentorLevel, MentorStatus, ProjectTier } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import { isBlocked } from "@/lib/auth/closed-account";
import { loadMentorFeeSnapshot, MentorFeeRateMissingError } from "@/lib/commerce/mentor-fees";
import { formatIstDate } from "@/lib/ist";
import { callOffDefense } from "@/lib/learning/defense";
import { addDays, giveDaysBack, lateNow } from "@/lib/learning/due-dates";
import { FEES_STAY } from "@/lib/learning/mentor-decisions";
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
import { notify } from "@/lib/notices";
import { ActionError } from "@/lib/safe-action";
import type { MentorChangeReason } from "@/lib/validation/mentor";

type Tx = Prisma.TransactionClient;

/** Assignments that use a mentor's capacity: the ones on runs still in progress. */
export const ACTIVE_ASSIGNMENT_WHERE = {
  unassignedAt: null,
  projectRun: { status: { in: UNFINISHED_RUN_STATUSES } },
} satisfies Prisma.MentorAssignmentWhereInput;

const LEVEL_RANK: Record<MentorLevel, number> = { ASSOCIATE: 0, SENIOR: 1, PRINCIPAL: 2 };

/** Why this mentor cannot take this run, in words for staff, or null. */
export function mentorBlocker(input: {
  mentor: {
    userId: string;
    status: MentorStatus;
    level: MentorLevel;
    maxActiveRuns: number;
    user: { banned: boolean; banExpires: Date | null };
  };
  activeRuns: number;
  run: { userId: string; requestedMentorLevel: MentorLevel | null };
  /** Who gave the final marking under appeal. Someone else has to mark the work again. */
  appealedReviewerId?: string | null;
}): string | null {
  const { mentor, run } = input;
  if (mentor.status !== "ACTIVE") return "Mentor not available.";
  if (isBlocked(mentor.user)) return "This mentor's account is blocked.";
  if (mentor.userId === run.userId) return "A mentor can't review their own project.";
  if (mentor.userId === input.appealedReviewerId) {
    return "This mentor gave the final marking that is under appeal.";
  }
  if (run.requestedMentorLevel && LEVEL_RANK[mentor.level] < LEVEL_RANK[run.requestedMentorLevel]) {
    return `The student paid for a ${run.requestedMentorLevel.toLowerCase()} mentor, and this mentor's level is ${mentor.level.toLowerCase()}.`;
  }
  if (input.activeRuns >= mentor.maxActiveRuns) return "Mentor is at capacity.";
  return null;
}

/** Whether a student they have now paid for a mentor above this level. Read it under the mentor's lock. */
export const paidForMore = async (tx: Tx, mentorProfileId: string, level: MentorLevel) =>
  (await tx.mentorAssignment.count({
    where: {
      mentorProfileId,
      unassignedAt: null,
      projectRun: {
        status: { in: UNFINISHED_RUN_STATUSES },
        requestedMentorLevel: {
          in: (Object.keys(LEVEL_RANK) as MentorLevel[]).filter((paid) => LEVEL_RANK[paid] > LEVEL_RANK[level]),
        },
      },
    },
  })) > 0;

/**
 * Locks a mentor and counts the runs in their hands, so two assignments cannot both take the last
 * place. NO KEY, because posting a fee references the mentor and must not wait for this. Taken before
 * the run's lock, never after it.
 */
export async function lockMentor(tx: Tx, mentorProfileId: string) {
  await tx.$queryRaw`SELECT "id" FROM "mentor_profiles" WHERE "id" = ${mentorProfileId}::uuid FOR NO KEY UPDATE`;
  const mentor = await tx.mentorProfile.findUnique({
    where: { id: mentorProfileId },
    include: {
      user: { select: { banned: true, banExpires: true } },
      _count: { select: { assignments: { where: ACTIVE_ASSIGNMENT_WHERE } } },
    },
  });
  if (!mentor) throw new ActionError("Mentor not available.");
  const { _count, ...profile } = mentor;
  return { profile, activeRuns: _count.assignments };
}

/** The fees agreed for this run are fixed now; a later rate change applies to later assignments. */
export async function createPrimaryAssignment(
  tx: Tx,
  input: {
    projectRunId: string;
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
      projectRunId: input.projectRunId,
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

/**
 * Takes a mentor off a run without a replacement: the vacancy starts now. Open reviews wait for the
 * next mentor with no reviewer and no target. Days their review was already late are given back here; the wait
 * from now on when someone takes over. The caller holds the run's lock. False when that mentor is not on the run.
 */
export async function startVacancy(
  tx: Tx,
  input: {
    projectRunId: string;
    mentorProfileId: string;
    reason: MentorChangeReason | "SUSPENDED";
    actorId: string;
    now: Date;
  },
): Promise<boolean> {
  const { projectRunId, mentorProfileId, now } = input;
  const wasPrimary = await tx.mentorAssignment.count({
    where: { projectRunId, mentorProfileId, role: "PRIMARY", unassignedAt: null },
  });
  const late = wasPrimary > 0 ? await lateNow(tx, projectRunId, now) : [];
  const closed = await tx.mentorAssignment.updateMany({
    where: { projectRunId, mentorProfileId, unassignedAt: null },
    data: { unassignedAt: now },
  });
  if (closed.count === 0) return false;
  await tx.projectReview.updateMany({
    where: {
      projectRunId,
      status: { in: OPEN_REVIEW_STATUSES },
      mentorAssignment: { mentorProfileId },
    },
    data: {
      status: "PENDING",
      reviewerId: null,
      mentorAssignmentId: null,
      dueAt: null,
    },
  });

  const run = await tx.projectRun.findUniqueOrThrow({
    where: { id: projectRunId },
    select: {
      ...runStateSelect,
      id: true,
      userId: true,
      sellerOrganizationId: true,
      dueAt: true,
      orderItem: { select: { totalMinor: true } },
      project: { select: { product: { select: { title: true } } } },
    },
  });
  const lateDays = await giveDaysBack(tx, run, { LATE_REVIEW: late }, {
    userId: input.actorId,
    kind: "ADMIN",
  });
  const dueAt = run.dueAt && addDays(run.dueAt, lateDays);
  if (wasPrimary > 0) {
    await tx.projectRun.updateMany({
      where: { id: run.id, status: run.status },
      data: { dueAt, finalMarkingDueAt: null },
    });
  }
  const defenseOff =
    wasPrimary > 0 ? await callOffDefense(tx, projectRunId, { userId: input.actorId, at: now }) : "";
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
  await notify(tx, [
    // Only a primary mentor leaves the learner without one.
    ...(vacantSince(run)
      ? [
          {
            userId: run.userId,
            kind: "project-change" as const,
            category: "PROJECT" as const,
            title: "Your mentor is no longer available",
            body: `We're finding a new mentor for “${run.project.product.title}”. ${defenseOff}${lateDays > 0 && dueAt ? `Your last review was late, so your project is now due on ${formatIstDate(dueAt)}. ` : ""}Your due date will move by the days you wait. ${options}`,
            actionUrl: `/learn/projects/${projectRunId}`,
          },
        ]
      : []),
    {
      userId: mentor.userId,
      kind: "mentor-work",
      category: "MENTOR",
      title: FORMER_MENTOR_TITLE,
      body: `You've been taken off “${run.project.product.title}”. ${FEES_STAY}`,
      actionUrl: "/mentor",
    },
  ]);
  await writeAudit(tx, {
    actorId: input.actorId,
    actorKind: "ADMIN",
    organizationId: run.sellerOrganizationId,
    action: "project.mentor.unassigned",
    entityType: "ProjectRun",
    entityId: projectRunId,
    changes: [
      { field: "mentorProfileId", before: mentorProfileId, after: null },
      { field: "reason", after: input.reason },
    ],
  });
  return true;
}
