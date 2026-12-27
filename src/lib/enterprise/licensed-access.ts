import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { recordDepartures } from "@/lib/enterprise/departures";
import { revokeCourseAccess } from "@/lib/learning/access-grants";
import { endRunWork, UNFINISHED_RUN_STATUSES } from "@/lib/learning/project-runs";
import { notify } from "@/lib/notices";

type Tx = Prisma.TransactionClient;

/**
 * Everything a licence stops paying for when it ends, or when one person's seat on it does: the
 * course access it granted and the project runs it funded that are not finished. Finished runs and
 * credentials stay, and so does access from any other source. The caller first ends the seat or the
 * licence in the same transaction, so nothing new is granted from it meanwhile.
 */
export async function endLicensedAccess(
  tx: Tx,
  licence: { licenseId: string; userId?: string },
  reason: "SEAT_REVOKED" | "LICENSE_ENDED",
): Promise<{ grantsRevoked: number; runsWithdrawn: number }> {
  const grantsRevoked = await revokeCourseAccess(tx, licence, reason);

  const withdrawn = await tx.projectRun.updateManyAndReturn({
    where: {
      licenseId: licence.licenseId,
      ...(licence.userId ? { userId: licence.userId } : {}),
      status: { in: UNFINISHED_RUN_STATUSES },
    },
    data: { status: "WITHDRAWN" },
    select: { id: true, userId: true },
  });
  if (withdrawn.length > 0) {
    await endRunWork(
      tx,
      withdrawn.map((run) => run.id),
    );
    await notify(tx, withdrawn.map((run) => ({
      userId: run.userId,
      kind: "project-change" as const,
      category: "PROJECT" as const,
      title: "Your project has been withdrawn",
      body: "Your organisation's licence no longer covers it. Finished projects and certificates are not affected.",
      actionUrl: `/learn/projects/${run.id}`,
    })));
  }
  // One person's seat: `revokeSeatCore` does this, once it has decided about the membership.
  if (!licence.userId) {
    const { organizationId } = await tx.license.findUniqueOrThrow({
      where: { id: licence.licenseId },
      select: { organizationId: true },
    });
    await recordDepartures(tx, organizationId);
  }
  return { grantsRevoked, runsWithdrawn: withdrawn.length };
}
