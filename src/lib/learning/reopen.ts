import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { lockLicenses } from "@/lib/enterprise/fanout";
import { lockMentor } from "@/lib/learning/mentor-assignments";
import { lockRun } from "@/lib/learning/project-runs";

/**
 * Giving a run one more paid review, by a grant or by an accepted appeal. Both take the same locks in
 * the same order (licence, order item, mentor, run) and refuse a run whose payment was taken back.
 */

/** What `paymentEnded` reads of a run. */
export const paymentSelect = {
  orderItem: { select: { fulfillmentStatus: true } },
  orgLicense: { select: { status: true, endsAt: true } },
  programEnrollment: { select: { status: true, licenseSeat: { select: { status: true } } } },
} satisfies Prisma.ProjectInstanceSelect;

const include = {
  project: { select: { title: true, tier: true, defenseRequired: true } },
  ...paymentSelect,
} satisfies Prisma.ProjectInstanceInclude;

type ReopenableRun = Prisma.ProjectInstanceGetPayload<{ include: typeof include }>;

/** Locks and reads the run. The mentor locked is the one given, or else its current primary one. */
export async function lockRunForExtraReview(
  tx: Prisma.TransactionClient,
  projectInstanceId: string,
  newMentorProfileId?: string,
) {
  const paidBy = await tx.projectInstance.findUnique({
    where: { id: projectInstanceId },
    select: {
      orgLicenseId: true,
      orderItemId: true,
      mentorAssignments: {
        where: { role: "PRIMARY", unassignedAt: null },
        select: { mentorProfileId: true },
      },
    },
  });
  if (paidBy?.orgLicenseId) await lockLicenses(tx, [paidBy.orgLicenseId]);
  if (paidBy?.orderItemId) {
    // `reverseOrderItem` changes the item before the run, so a sale taken back is seen here.
    await tx.$queryRaw`SELECT "id" FROM "order_items" WHERE "id" = ${paidBy.orderItemId}::uuid FOR SHARE`;
  }
  const mentorProfileId = newMentorProfileId ?? paidBy?.mentorAssignments[0]?.mentorProfileId;
  const mentor = mentorProfileId ? await lockMentor(tx, mentorProfileId) : null;
  await lockRun(tx, projectInstanceId);
  const run = await tx.projectInstance.findUnique({ where: { id: projectInstanceId }, include });
  return { run, mentor };
}

/** Whether what paid for a finished run has ended. A finished run outlives it; one in progress does not. */
export function paymentEnded(
  run: Pick<ReopenableRun, "orderItem" | "orgLicense" | "programEnrollment">,
  now: Date,
): boolean {
  const seat = run.programEnrollment?.licenseSeat;
  return Boolean(
    run.orderItem?.fulfillmentStatus === "REFUNDED" ||
      run.programEnrollment?.status === "DROPPED" ||
      (seat && seat.status !== "ACTIVATED") ||
      (run.orgLicense && (run.orgLicense.status !== "ACTIVE" || run.orgLicense.endsAt <= now)),
  );
}

export const PAYMENT_ENDED =
  "What paid for this project was refunded or has ended, so it can't be opened again.";
