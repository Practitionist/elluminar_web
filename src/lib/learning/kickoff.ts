import "server-only";

import type { Prisma } from "@/generated/prisma/client";

/**
 * Moving or cancelling a kickoff. The refund is open and the work closed until the kickoff time, so
 * a new time is never earlier than one the learner was already given: their right only grows.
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
