import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { WORKING_MENTOR_STATUSES, workNotOpenReason } from "@/lib/learning/project-runs";
import { ActionError } from "@/lib/safe-action";

/** What every decision of a mentor asks first, under the run's lock. */

/** A mentor who was replaced meanwhile can no longer decide anything. */
export async function requireMentorOfRun(
  tx: Prisma.TransactionClient,
  userId: string,
  projectRunId: string,
) {
  const assignment = await tx.mentorAssignment.findFirst({
    where: {
      projectRunId,
      unassignedAt: null,
      mentorProfile: { userId, status: { in: WORKING_MENTOR_STATUSES } },
    },
    include: { mentorProfile: true },
  });
  if (!assignment) throw new ActionError("You're not the mentor on this project.");
  return assignment;
}

/** Refuses until the project starts, and while a kickoff is owed. */
export async function requireOpenForWork(tx: Prisma.TransactionClient, projectRunId: string) {
  const run = await tx.projectRun.findUniqueOrThrow({
    where: { id: projectRunId },
    select: {
      mentorKickoffAt: true,
      kickoffOutcome: true,
      mentorMissedKickoffAt: true,
      studentMissedKickoffAt: true,
    },
  });
  const closed = workNotOpenReason(run, new Date());
  if (closed) throw new ActionError(closed);
}
