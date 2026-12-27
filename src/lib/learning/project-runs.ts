import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type {
  KickoffOutcome,
  MentorAssignmentRole,
  MentorStatus,
  ProjectRunStatus,
  ProjectReviewStatus,
  RefundStatus,
} from "@/generated/prisma/enums";
import { formatIstDate, formatIstDateTime, istDay } from "@/lib/ist";

/**
 * The rules of a project run (`ProjectRun`) that several writers share: which states are live,
 * since when a run has had no mentor, whether it has started, and what ends with it. What its price can be
 * refunded for is `src/lib/commerce/project-refund.ts`.
 */

type Tx = Prisma.TransactionClient;

export const DAY_MS = 86_400_000;

/** What an audit row about a run says in `entityType`. Rows are never changed, so those written before the rename keep the old name. */
export const RUN_ENTITY_TYPES = ["ProjectRun", "ProjectInstance"];

/** A mentor has been assigned, so the run needs one until its verdict. */
export const STARTED_RUN_STATUSES = [
  "IN_PROGRESS",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "DEFENSE_PENDING",
] satisfies ProjectRunStatus[];

/** Runs that can still change. PASSED, FAILED, WITHDRAWN and REFUNDED are final. */
export const UNFINISHED_RUN_STATUSES = [
  "PENDING_KICKOFF",
  ...STARTED_RUN_STATUSES,
] satisfies ProjectRunStatus[];

export const OPEN_REVIEW_STATUSES = ["PENDING", "IN_PROGRESS"] satisfies ProjectReviewStatus[];

/** A mentor who may work on the projects they have. A paused one keeps them and gets no new ones (`mentorBlocker`). */
export const WORKING_MENTOR_STATUSES = ["ACTIVE", "PAUSED"] satisfies MentorStatus[];
export const isWorkingMentor = (status: MentorStatus) => status === "ACTIVE" || status === "PAUSED";

/** Session rows that are not a call with a mentor (`calls.ts`). A call has its own pages and its own rule about who may join. */
export const NOT_A_CALL = { mentorAssignmentId: null } satisfies Prisma.LiveSessionWhereInput;

const OPEN_REFUND_STATUSES = ["REQUESTED", "APPROVED", "PROCESSING"] satisfies RefundStatus[];

/** How long a started run may go without a mentor before its learner may choose a full refund. */
export const MENTOR_VACANCY_REFUND_DAYS = 7;

/** A run opened again after a FAIL gives the student at least this long to fix the work. */
export const REOPENED_RUN_MIN_DAYS = 14;

/** The due date of a run opened again: later by the days since the verdict, and never sooner than above. */
export function dueDateAfterReopening(
  run: {
    dueAt: Date | null;
    completedAt: Date | null;
  },
  now: Date,
): Date {
  const since = run.completedAt ? vacancyDays(run.completedAt, now) : 0;
  return new Date(
    Math.max(
      (run.dueAt?.getTime() ?? 0) + since * DAY_MS,
      now.getTime() + REOPENED_RUN_MIN_DAYS * DAY_MS,
    ),
  );
}

const includesStatus = (list: readonly ProjectRunStatus[], status: ProjectRunStatus) =>
  list.includes(status);

export const isStartedRun = (status: ProjectRunStatus) =>
  includesStatus(STARTED_RUN_STATUSES, status);

export const isUnfinishedRun = (status: ProjectRunStatus) =>
  includesStatus(UNFINISHED_RUN_STATUSES, status);

/** The columns the rules below read. Select `mentorAssignments` unfiltered. */
export const runStateSelect = {
  status: true,
  mentorKickoffAt: true,
  kickoffOutcome: true,
  mentorMissedKickoffAt: true,
  studentMissedKickoffAt: true,
  startedAt: true,
  mentorAssignments: { select: { role: true, unassignedAt: true } },
} satisfies Prisma.ProjectRunSelect;

/** What says when a run started, and whether its mentor still owes the student a kickoff. */
export type KickoffFacts = {
  mentorKickoffAt: Date | null;
  kickoffOutcome: KickoffOutcome | null;
  mentorMissedKickoffAt: Date | null;
  studentMissedKickoffAt: Date | null;
};

export type RunState = KickoffFacts & {
  status: ProjectRunStatus;
  startedAt: Date | null;
  mentorAssignments: Array<{ role: MentorAssignmentRole; unassignedAt: Date | null }>;
};

/** Started runs with no primary mentor. */
export const VACANT_RUN_WHERE = {
  status: { in: STARTED_RUN_STATUSES },
  mentorAssignments: { none: { role: "PRIMARY", unassignedAt: null } },
} satisfies Prisma.ProjectRunWhereInput;

/** Started runs whose mentor can't sign in, so the student waits as if there were none. Staff choose another. */
export const BLOCKED_MENTOR_RUN_WHERE = {
  status: { in: STARTED_RUN_STATUSES },
  mentorAssignments: { some: { role: "PRIMARY", unassignedAt: null, mentorProfile: { user: { banned: true } } } },
} satisfies Prisma.ProjectRunWhereInput;

/**
 * Since when a started run has had no primary mentor, or null while it has one. A mentor who leaves
 * or is suspended has the assignment closed, so its end is the start of the vacancy.
 */
export function vacantSince(run: RunState): Date | null {
  if (!isStartedRun(run.status)) return null;
  const primary = run.mentorAssignments.filter((a) => a.role === "PRIMARY");
  if (primary.some((a) => a.unassignedAt === null)) return null;
  const last = Math.max(...primary.map((a) => a.unassignedAt!.getTime()));
  return Number.isFinite(last) ? new Date(last) : run.startedAt;
}

/** Whole days without a mentor, rounded up, so the due date never moves by less than was lost. */
export function vacancyDays(since: Date, now: Date): number {
  return Math.max(0, Math.ceil((now.getTime() - since.getTime()) / DAY_MS));
}

/** Whether the vacancy is old enough for the learner to choose a refund, or to be withdrawn. */
export function vacancyIsOverdue(since: Date | null, at: Date): boolean {
  return since !== null && at.getTime() - since.getTime() >= MENTOR_VACANCY_REFUND_DAYS * DAY_MS;
}

/** The mentor missed a kickoff and none has been held since. */
export const mentorMissedKickoff = (run: KickoffFacts): boolean =>
  run.kickoffOutcome === "MENTOR_ABSENT" ||
  (run.mentorMissedKickoffAt !== null && run.kickoffOutcome !== "HELD");

/** `time` is still ahead, or it came with no mentor to hold the call, or there is no time. */
function notReached(run: RunState, time: Date | null, at: Date): boolean {
  if (run.status === "PENDING_KICKOFF" || !time) return true;
  const since = vacantSince(run);
  return at < time || (since !== null && since < time);
}

/** The call at `mentorKickoffAt` has not taken place yet. It can be a second one, in a started project. */
export const isBeforeCall = (run: RunState, at: Date): boolean =>
  notReached(run, run.mentorKickoffAt, at);

/**
 * The project has not started: its kickoff is still ahead, its time came with no mentor to hold it, it was
 * cancelled and has no new time yet, or the mentor missed it and none has been held since. A free new call
 * for a student who missed theirs does not undo the start.
 */
export const isBeforeKickoff = (run: RunState, at: Date): boolean =>
  mentorMissedKickoff(run) ||
  notReached(run, run.studentMissedKickoffAt ?? run.mentorKickoffAt, at);

/**
 * Why work on the run cannot be handed in or judged yet, or null. The full refund is open until the project
 * starts, so a review before that could be paid for and then refunded. Ask it under the run's lock.
 */
export function workNotOpenReason(run: KickoffFacts, now: Date): string | null {
  if (mentorMissedKickoff(run)) {
    return "This project goes on once a new kickoff has been held, because the mentor missed the last one.";
  }
  const start = run.studentMissedKickoffAt ?? run.mentorKickoffAt;
  if (!start) return "This project opens at the kickoff, which isn't scheduled yet.";
  if (start <= now) return null;
  return `This project opens at ${formatIstDateTime(start)}, the time of the kickoff.`;
}

/** The due date has passed once its day is over in India: the student is shown a day, not a time. */
export const isPastDue = (dueAt: Date | null, now: Date): boolean =>
  dueAt !== null && istDay(now) > istDay(dueAt);

/**
 * Why a FAIL cannot be given yet, or null. The final marking comes after the student has fixed the work,
 * so it waits until every step they mark is done (`stepsToMark`) or the due date has passed. A step the
 * student checks alone is never waited for.
 * No review may be open: its step is not finished because of the mentor.
 */
export function failNotAllowedReason(
  run: { dueAt: Date | null; stepsLeft: string[] },
  now: Date,
): string | null {
  if (run.stepsLeft.length === 0 || isPastDue(run.dueAt, now)) return null;
  return `These steps are not finished yet: ${run.stepsLeft.join(", ")}. You can record a FAIL once every step you review is done${run.dueAt ? `, or after the due date, ${formatIstDate(run.dueAt)}` : ""}.`;
}

/**
 * Takes the run's row lock. Every change of a run's status, mentor or reviews takes it first (after
 * the mentor's lock, when both are needed), so what is read afterwards stays true until the commit.
 */
export async function lockRun(tx: Tx, projectRunId: string) {
  await tx.$queryRaw`SELECT "id" FROM "project_runs" WHERE "id" = ${projectRunId}::uuid FOR UPDATE`;
}

/** Failed, and neither tried again nor closed by staff: the money is still owed. */
export const OWED_REFUND_WHERE = {
  status: "FAILED",
  failureClosedAt: null,
} satisfies Prisma.RefundWhereInput;

/** A refund that puts the project on hold: undecided, on its way, or failed and still owed. */
export const HOLDING_REFUND_WHERE = {
  OR: [{ status: { in: OPEN_REFUND_STATUSES } }, OWED_REFUND_WHERE],
} satisfies Prisma.RefundWhereInput;

/**
 * Whether the learner has a refund open on the item that paid for the run. One that failed counts while it is
 * owed, so what they asked for cannot change under them. Read it under the lock.
 */
export async function hasOpenRefund(tx: Tx, orderItemId: string | null): Promise<boolean> {
  if (!orderItemId) return false;
  const open = await tx.refund.count({
    where: { orderItemId, ...HOLDING_REFUND_WHERE },
  });
  return open > 0;
}

/** Ends the work on runs that were withdrawn or refunded: the mentor's slot, open reviews, booked calls. */
export async function endRunWork(tx: Tx, projectRunIds: string[], now = new Date()) {
  if (projectRunIds.length === 0) return;
  const run = { projectRunId: { in: projectRunIds } };
  await tx.mentorAssignment.updateMany({
    where: { ...run, unassignedAt: null },
    data: { unassignedAt: now },
  });
  await tx.projectReview.updateMany({
    where: { ...run, status: { in: OPEN_REVIEW_STATUSES } },
    data: { status: "CANCELLED" },
  });
  await tx.projectRun.updateMany({
    where: { id: { in: projectRunIds }, finalMarkingDueAt: { not: null } },
    data: { finalMarkingDueAt: null },
  });
  await tx.liveSession.updateMany({
    where: { ...run, ...NOT_A_CALL, status: "SCHEDULED" },
    data: { status: "CANCELLED" },
  });
  // A call whose time has passed keeps waiting for its report: the project comes back when its refund fails.
  await tx.liveSession.updateMany({
    where: { ...run, mentorAssignmentId: { not: null }, outcome: null, scheduledStartAt: { gt: now } },
    data: { outcome: "CANCELLED", outcomeAt: now, status: "CANCELLED" },
  });
}
