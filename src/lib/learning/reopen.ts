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

/** What `paymentEnded` and `newerLicence` read of a run. */
export const paymentSelect = {
  licenseId: true,
  orderItem: { select: { fulfillmentStatus: true } },
  license: { select: { status: true, endsAt: true } },
  programEnrollment: {
    select: {
      status: true,
      licenseSeat: {
        select: {
          status: true,
          licenseId: true,
          license: { select: { status: true, endsAt: true } },
        },
      },
    },
  },
} satisfies Prisma.ProjectRunSelect;

type PaidRun = Prisma.ProjectRunGetPayload<{ select: typeof paymentSelect }>;

const include = {
  project: { select: { product: { select: { title: true } }, tier: true, defenseRequired: true } },
  orderItem: paymentSelect.orderItem,
  license: paymentSelect.license,
  programEnrollment: paymentSelect.programEnrollment,
} satisfies Prisma.ProjectRunInclude;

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
  run: Omit<PaidRun, "licenseId">,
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
 * The licence of the student's seat when it is another than the run's and pays now. Enrolling someone again
 * on another licence moves only their unfinished runs, so a finished one still names the old licence.
 */
export function newerLicence(run: PaidRun, now: Date): string | null {
  const seat = run.programEnrollment?.licenseSeat;
  if (!seat || seat.licenseId === run.licenseId) return null;
  return paymentEnded({ ...run, license: seat.license }, now) ? null : seat.licenseId;
}

/**
 * What would pay for a finished run if it were opened again, or null when nothing would. `moveTo` is the newer
 * licence, when it has a mentored run of this project left: the same rule as for unfinished runs. Otherwise the
 * run stays with what paid for it. The student's page, an appeal and `fundReopening` all ask this. Only the last
 * holds the licences' locks, so only its answer is certain.
 */
export async function reopeningFunding(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  run: PaidRun & { projectId: string; userId: string },
  now: Date,
): Promise<{ moveTo: string | null } | null> {
  const licenseId = newerLicence(run, now);
  const { projectId, userId } = run;
  if (licenseId && (await mentoredRunAvailable(tx, { licenseId, projectId, userId }))) {
    return { moveTo: licenseId };
  }
  return paymentEnded(run, now) ? null : { moveTo: null };
}

/**
 * Call it before a finished run is opened again: moves it to the newer licence, and refuses when nothing pays
 * for it. The caller holds the locks of `lockRunForExtraReview`.
 */
export async function fundReopening(
  tx: Prisma.TransactionClient,
  run: PaidRun & { id: string; projectId: string; userId: string },
  now: Date,
): Promise<void> {
  const funding = await reopeningFunding(tx, run, now);
  if (!funding) throw new ActionError(PAYMENT_ENDED);
  if (funding.moveTo) {
    await tx.projectRun.update({ where: { id: run.id }, data: { licenseId: funding.moveTo } });
  }
}

const PAYMENT_ENDED =
  "What paid for this project was refunded or has ended, so it can't be opened again.";
