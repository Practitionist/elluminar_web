import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { lockLicenses, mentoredRunAvailable } from "@/lib/enterprise/fanout";
import { lockMentor } from "@/lib/learning/mentor-assignments";
import { lockRun } from "@/lib/learning/project-runs";
import { ActionError } from "@/lib/safe-action";

/**
 * Giving a run one more paid review, by a grant or by an accepted appeal. Both take the same locks in
 * the same order (licence, programme enrolment and seat, order item, mentor, run) and refuse a run whose
 * payment was taken back.
 */

/** What `paymentEnded` reads of a run. */
export const paymentSelect = {
  orderItem: { select: { fulfillmentStatus: true } },
  license: { select: { status: true, endsAt: true } },
  programEnrollment: { select: { status: true, licenseSeat: { select: { status: true } } } },
} satisfies Prisma.ProjectRunSelect;

const include = {
  project: { select: { title: true, tier: true, defenseRequired: true } },
  ...paymentSelect,
  programEnrollment: {
    select: {
      status: true,
      licenseSeat: {
        select: { status: true, licenseId: true, license: paymentSelect.license },
      },
    },
  },
} satisfies Prisma.ProjectRunInclude;

type ReopenableRun = Prisma.ProjectRunGetPayload<{ include: typeof include }>;

/** Locks and reads the run. The mentor locked is the one given, or else its current primary one. */
export async function lockRunForExtraReview(
  tx: Prisma.TransactionClient,
  projectRunId: string,
  newMentorProfileId?: string,
) {
  const paidBy = await tx.projectRun.findUnique({
    where: { id: projectRunId },
    select: {
      licenseId: true,
      orderItemId: true,
      programEnrollmentId: true,
      programEnrollment: { select: { licenseSeat: { select: { licenseId: true } } } },
      mentorAssignments: {
        where: { role: "PRIMARY", unassignedAt: null },
        select: { mentorProfileId: true },
      },
    },
  });
  // The seat can be on a newer licence than the one that started the run (`fundReopening`).
  const seatLicenseId = paidBy?.programEnrollment?.licenseSeat?.licenseId;
  await lockLicenses(
    tx,
    [paidBy?.licenseId, seatLicenseId].filter((id) => id != null),
  );
  if (paidBy?.programEnrollmentId) {
    await tx.$queryRaw`SELECT "id" FROM "program_enrollments" WHERE "id" = ${paidBy.programEnrollmentId}::uuid FOR SHARE`;
    await tx.$queryRaw`
      SELECT s."id" FROM "program_enrollments" pe
      JOIN "license_seats" s ON s."id" = pe."license_seat_id"
      WHERE pe."id" = ${paidBy.programEnrollmentId}::uuid FOR SHARE OF s`;
  }
  if (paidBy?.orderItemId) {
    // `reverseOrderItem` changes the item before the run, so a sale taken back is seen here.
    await tx.$queryRaw`SELECT "id" FROM "order_items" WHERE "id" = ${paidBy.orderItemId}::uuid FOR SHARE`;
  }
  const mentorProfileId = newMentorProfileId ?? paidBy?.mentorAssignments[0]?.mentorProfileId;
  const mentor = mentorProfileId ? await lockMentor(tx, mentorProfileId) : null;
  await lockRun(tx, projectRunId);
  const run = await tx.projectRun.findUnique({ where: { id: projectRunId }, include });
  if (run?.programEnrollment?.licenseSeat?.licenseId !== seatLicenseId) {
    throw new ActionError("The student's seat changed meanwhile. Reload and retry.");
  }
  return { run, mentor };
}

/** Whether what paid for a finished run has ended. A finished run outlives it; one in progress does not. */
export function paymentEnded(
  run: Prisma.ProjectRunGetPayload<{ select: typeof paymentSelect }>,
  now: Date,
): boolean {
  const seat = run.programEnrollment?.licenseSeat;
  return Boolean(
    run.orderItem?.fulfillmentStatus === "REFUNDED" ||
      run.programEnrollment?.status === "DROPPED" ||
      (seat && seat.status !== "ACTIVATED") ||
      (run.license && (run.license.status !== "ACTIVE" || run.license.endsAt <= now)),
  );
}

/**
 * Call it before a finished run is opened again. A student who was enrolled again on another licence has
 * a seat there, but the enrolment moves only unfinished runs, so the run moves now, by the same rule: the
 * new licence must have a mentored run of this project left. Otherwise it stays with the licence that
 * started it. Refuses when nothing pays for the run. The caller holds the locks of `lockRunForExtraReview`.
 */
export async function fundReopening(
  tx: Prisma.TransactionClient,
  run: ReopenableRun,
  now: Date,
): Promise<void> {
  const seat = run.programEnrollment?.licenseSeat;
  if (seat && seat.licenseId !== run.licenseId) {
    const moved = { ...run, licenseId: seat.licenseId, license: seat.license };
    if (
      !paymentEnded(moved, now) &&
      (await mentoredRunAvailable(tx, {
        licenseId: seat.licenseId,
        projectId: run.projectId,
        userId: run.userId,
      }))
    ) {
      await tx.projectRun.update({
        where: { id: run.id },
        data: { licenseId: seat.licenseId },
      });
      return;
    }
  }
  if (paymentEnded(run, now)) throw new ActionError(PAYMENT_ENDED);
}

const PAYMENT_ENDED =
  "What paid for this project was refunded or has ended, so it can't be opened again.";
