import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";

/**
 * The programme licences already sold, or valued by staff, that include this project while a new version
 * raises its number of mentor reviews above that of the last approved one. Their price stays as it is and
 * every new run costs more, so staff see them before they approve the version. A credit pool pays today's
 * price, so it is not here.
 */
export async function licencesFacingMoreReviews(
  project: { id: string; includedReviews: number; approvedReviews: number | null },
  client: Pick<Prisma.TransactionClient, "license"> = db,
  now = new Date(),
) {
  if (project.approvedReviews === null || project.includedReviews <= project.approvedReviews) {
    return [];
  }
  return client.license.findMany({
    where: {
      kind: "PROGRAM",
      endsAt: { gt: now },
      program: { items: { some: { projectId: project.id } } },
      OR: [
        { status: "ACTIVE" },
        { confirmedValueMinor: { not: null }, status: { notIn: ["CANCELLED", "EXPIRED"] } },
      ],
    },
    orderBy: { endsAt: "desc" },
    select: {
      id: true,
      seats: true,
      endsAt: true,
      organization: { select: { displayName: true } },
      program: { select: { title: true } },
    },
  });
}
