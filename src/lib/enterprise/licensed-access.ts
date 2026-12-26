import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { ProjectInstanceStatus } from "@/generated/prisma/enums";
import { revokeCourseAccess } from "@/lib/learning/access-grants";

type Tx = Prisma.TransactionClient;

/** Runs still in progress. PASSED and FAILED runs are finished work and are never withdrawn. */
const UNFINISHED_RUN_STATUSES = [
  "PENDING_KICKOFF",
  "IN_PROGRESS",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "DEFENSE_PENDING",
] satisfies ProjectInstanceStatus[];

/**
 * Everything a licence stops paying for when it ends, or when one person's seat on it does: the
 * course access it granted and the project runs it funded that are not finished. Finished runs and
 * credentials stay, and so does access from any other source. The caller first ends the seat or the
 * licence in the same transaction, so nothing new is granted from it meanwhile.
 */
export async function endLicensedAccess(
  tx: Tx,
  licence: { orgLicenseId: string; userId?: string },
  reason: "SEAT_REVOKED" | "LICENSE_ENDED",
): Promise<{ grantsRevoked: number; runsWithdrawn: number }> {
  const grantsRevoked = await revokeCourseAccess(tx, licence, reason);

  const withdrawn = await tx.projectInstance.updateManyAndReturn({
    where: {
      orgLicenseId: licence.orgLicenseId,
      ...(licence.userId ? { userId: licence.userId } : {}),
      status: { in: UNFINISHED_RUN_STATUSES },
    },
    data: { status: "WITHDRAWN" },
    select: { id: true, userId: true },
  });
  if (withdrawn.length > 0) {
    const ids = withdrawn.map((run) => run.id);
    const now = new Date();
    // The mentor's slot, open reviews and booked calls go with the run.
    await tx.mentorAssignment.updateMany({
      where: { projectInstanceId: { in: ids }, unassignedAt: null },
      data: { unassignedAt: now },
    });
    await tx.projectReview.updateMany({
      where: { projectInstanceId: { in: ids }, status: { in: ["PENDING", "IN_PROGRESS"] } },
      data: { status: "CANCELLED" },
    });
    await tx.liveSession.updateMany({
      where: { projectInstanceId: { in: ids }, status: "SCHEDULED" },
      data: { status: "CANCELLED" },
    });
    await tx.notification.createMany({
      data: withdrawn.map((run) => ({
        userId: run.userId,
        category: "PROJECT" as const,
        title: "Your project has been withdrawn",
        body: "Your organization's licence no longer covers it. Finished projects and certificates are not affected.",
        actionUrl: `/learn/projects/${run.id}`,
      })),
    });
  }
  return { grantsRevoked, runsWithdrawn: withdrawn.length };
}
