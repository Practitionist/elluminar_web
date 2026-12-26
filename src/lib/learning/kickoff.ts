import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { isBeforeKickoff, mentorMissedKickoff, vacancyDays, type RunState } from "@/lib/learning/project-runs";

/**
 * Moving or cancelling a kickoff. The refund is open and the work closed until the kickoff time, so
 * a new time is never earlier than one the learner was already given: their right only grows.
 *
 * A missed kickoff gets a new time in the same way. Which one it replaces is kept on the run: after a mentor's
 * absence the project counts as not started until a kickoff is HELD, after a student's it stays started.
 */

export const KICKOFF_CANCELLED = "project.kickoff.cancelled";
export const KICKOFF_RESCHEDULED = "project.kickoff.rescheduled";

/**
 * A mentor can set a kickoff at most this far ahead: it only ever moves later, so a mistyped year
 * could not be put right. Staff have no limit.
 */
export const MENTOR_KICKOFF_MAX_DAYS = 30;

/** The mentor whose call the kickoff is: the primary one, still assigned and still active. */
export const kickoffMentorWhere = (userId?: string) =>
  ({
    role: "PRIMARY",
    unassignedAt: null,
    mentorProfile: { userId, status: "ACTIVE" },
  }) satisfies Prisma.MentorAssignmentWhereInput;

/** Runs whose kickoff this person arranges: staff every run, a mentor the ones they are assigned to. */
export const kickoffManagerWhere = (user: { id: string; isStaff: boolean }) =>
  (user.isStaff
    ? {}
    : { mentorAssignments: { some: kickoffMentorWhere(user.id) } }) satisfies Prisma.ProjectInstanceWhereInput;

/**
 * The kickoff time the learner was last given: the scheduled one, or after a cancellation the one
 * that was cancelled, which the audit log keeps.
 */
export async function promisedKickoffAt(
  tx: Prisma.TransactionClient,
  run: { id: string; mentorKickoffAt: Date | null },
): Promise<Date | null> {
  if (run.mentorKickoffAt) return run.mentorKickoffAt;
  const cancelled = await tx.auditLog.findFirst({
    where: { entityType: "ProjectInstance", entityId: run.id, action: KICKOFF_CANCELLED },
    orderBy: { createdAt: "desc" },
    select: { changes: { where: { field: "mentorKickoffAt" }, select: { before: true } } },
  });
  const before = cancelled?.changes[0]?.before;
  return before ? new Date(before) : null;
}

/** Why the kickoff cannot be moved to `next`, or null. */
export function newKickoffBlocker(next: Date, promised: Date | null, now: Date): string | null {
  if (next <= now) return "Kickoff must be in the future.";
  if (promised && next < promised) {
    return "A kickoff can only move later than the time the student was given, because their refund is open until then.";
  }
  return null;
}

/**
 * Why the kickoff cannot be given another time now, or null: before its time it can, and after it only when it
 * was missed. A student who missed one gets exactly one free new call. Beyond that only staff can set one, and
 * only while a kickoff is still owed because the mentor missed one.
 */
export function kickoffMoveBlocker(
  run: RunState,
  by: { isStaff: boolean },
  now: Date,
): string | null {
  if (!run.mentorKickoffAt || run.mentorKickoffAt > now) return null;
  if (!run.mentorAssignments.some((a) => a.role === "PRIMARY" && a.unassignedAt === null)) {
    return "The kickoff time has passed and there is no mentor. Assign one, with a new time if the kickoff was missed.";
  }
  switch (run.kickoffOutcome) {
    case null:
      return "The kickoff time has passed. Report what happened first: only a missed kickoff gets a new time.";
    case "HELD":
      return "The kickoff was held, so it can't get a new time.";
    case "MENTOR_ABSENT":
      return null;
    case "STUDENT_ABSENT":
      if (!run.studentMissedKickoffAt || (by.isStaff && mentorMissedKickoff(run))) return null;
      return "The student has already had their one free new kickoff.";
  }
}

/** The columns that change with a new time: the report is about the old one, which is kept if it was missed. */
export const newCallData = (run: RunState) => ({
  kickoffOutcome: null,
  ...(run.kickoffOutcome === "MENTOR_ABSENT"
    ? { mentorMissedKickoffAt: run.mentorMissedKickoffAt ?? run.mentorKickoffAt }
    : {}),
  ...(run.kickoffOutcome === "STUDENT_ABSENT"
    ? { studentMissedKickoffAt: run.studentMissedKickoffAt ?? run.mentorKickoffAt }
    : {}),
});

/**
 * How a kickoff's new time moves the due date, as `dueDateAfterReplacement` reads it. A project that has not
 * started gets its full duration from the new time. After a mentor's absence it gets back the days from the
 * last time given (`promised`) to the new one, whoever sets it. A student's absence moves nothing.
 */
export function dueDateShift(
  run: RunState,
  next: Date,
  promised: Date | null,
  now: Date,
): { vacancyDays: number; newKickoffAt: Date | null } {
  if (run.kickoffOutcome === "STUDENT_ABSENT") return { vacancyDays: 0, newKickoffAt: null };
  if (mentorMissedKickoff(run)) {
    return { vacancyDays: promised ? vacancyDays(promised, next) : 0, newKickoffAt: null };
  }
  return { vacancyDays: 0, newKickoffAt: isBeforeKickoff(run, now) ? next : null };
}
