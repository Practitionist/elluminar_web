import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { cohortStatusAt } from "@/lib/commerce/cohort-seats";
import { db } from "@/lib/db";
import { formatIstDate, istDay } from "@/lib/ist";
import {
  cancelledWords,
  isLeftToBuyer,
  movedWords,
  nextMomentCancelled,
  nextMomentMoved,
  peopleInCohort,
  withRefunds,
} from "@/lib/learning/cohort-notices";
import { notify } from "@/lib/notices";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { ActionError } from "@/lib/safe-action";

/**
 * Saving, moving and cancelling a cohort. Each holds the cohort's row, as a checkout does that sells a seat in it, so
 * nobody gets a seat of a cohort that is being cancelled, and nobody in it is left out of what is told.
 */

type Tx = Prisma.TransactionClient;
type Owned = { cohortId: string; courseId: string; organizationId: string };
type Actor = { actorId: string; actorKind: "USER" | "ADMIN" };

const CLOSES_LATE = "The last day to join must be before the cohort starts.";
const ENDS_EARLY = "The cohort can't end before it starts.";
const IN_THE_PAST = "Choose a start in the future.";

type CohortData = {
  name: string;
  slug: string;
  startsAt: Date;
  endsAt: Date | null;
  enrollmentClosesAt: Date | null;
  capacity: number | null;
};

function checkDates({ startsAt, endsAt, enrollmentClosesAt }: CohortData) {
  if (enrollmentClosesAt && enrollmentClosesAt > startsAt) throw new ActionError(CLOSES_LATE);
  if (endsAt && endsAt < startsAt) throw new ActionError(ENDS_EARLY);
}

/** The caller has checked that the course is the organization's. */
export async function createCohort(
  owner: { courseId: string; organizationId: string },
  data: CohortData,
): Promise<string> {
  checkDates(data);
  if (data.startsAt <= new Date()) throw new ActionError(IN_THE_PAST);
  return (await db.cohort.create({ data: { ...data, ...owner, status: "OPEN" } })).id;
}

/** Holds the cohort until the transaction ends. Not against a key-share lock: a new price of it does not have to wait. */
async function lockCohort(tx: Tx, { cohortId, courseId, organizationId }: Owned) {
  await tx.$queryRaw`
    SELECT "id" FROM "cohorts"
     WHERE "id" = ${cohortId}::uuid AND "course_id" = ${courseId}::uuid AND "organization_id" = ${organizationId}::uuid
       FOR NO KEY UPDATE`;
  const cohort = await tx.cohort.findFirst({
    where: { id: cohortId, courseId, organizationId },
    include: {
      course: { select: { instructors: { select: { userId: true } }, product: { select: { title: true } } } },
    },
  });
  if (!cohort) throw new ActionError("Cohort not found.");
  return cohort;
}

/** Saves the form. Another day of the start is a move: everybody in it is told, and it is kept for the refund rule. */
export async function updateCohort(owned: Owned, data: CohortData, actor: Actor): Promise<void> {
  await db.$transaction(async (tx) => {
    const cohort = await lockCohort(tx, owned);
    if (cohort.status === "CANCELLED") {
      throw new ActionError("This cohort was cancelled, so it can't be changed.");
    }
    const now = new Date();
    const moved = istDay(data.startsAt) !== istDay(cohort.startsAt);
    if (moved && cohort.startsAt <= now && cohort.status !== "DRAFT") {
      throw new ActionError("This cohort has started, so its start can't be moved. You can cancel it instead.");
    }
    if (moved && data.startsAt <= now) throw new ActionError(IN_THE_PAST);
    // The form knows days only, so the same day is the same start.
    const saved = { ...data, startsAt: moved ? data.startsAt : cohort.startsAt };
    checkDates(saved);
    await tx.cohort.update({
      where: { id: cohort.id },
      data: { ...saved, ...(cohort.status === "DRAFT" ? { status: "OPEN" } : {}) },
    });
    if (!moved) return;

    const move = { fromStartsAt: cohort.startsAt, toStartsAt: saved.startsAt };
    const { createdAt } = await tx.cohortMove.create({
      // Ours, not the database's clock: the people in it are read as of this moment.
      data: { organizationId: cohort.organizationId, cohortId: cohort.id, ...move, createdAt: new Date() },
    });
    const people = await withRefunds(tx, await peopleInCohort(tx, cohort.id, createdAt), createdAt);
    await notify(
      tx,
      people.map(({ userId, refund }) => ({
        userId,
        kind: "cohort-change",
        startsAt: nextMomentMoved(move, createdAt),
        category: "LIVE",
        title: `New start on ${formatIstDate(move.toStartsAt)}: ${cohort.course.product.title}, ${saved.name}`,
        body: movedWords(move, refund).join(" "),
        actionUrl: refund ? "/learn/orders" : "/learn/classes",
      })),
    );
    await writeAudit(tx, {
      ...actor,
      organizationId: cohort.organizationId,
      action: "cohort.moved",
      entityType: "Cohort",
      entityId: cohort.id,
      changes: [
        { field: "startsAt", before: move.fromStartsAt.toISOString(), after: move.toStartsAt.toISOString() },
      ],
    });
  }, CHANGE_TX_OPTIONS);
}

/** A large cohort is told in one transaction. */
const CHANGE_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

/**
 * Ends the sale, calls off the planned classes and tells the people in it, once. The money follows in
 * `requestCohortRefunds`, outside this transaction, because each refund takes its payment's lock. False when it was
 * cancelled before: then only the money is looked at again.
 */
export async function cancelCohort(owned: Owned, reason: string, actor: Actor): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const cohort = await lockCohort(tx, owned);
    if (cohort.status === "CANCELLED") return false;
    const now = new Date();
    if (cohortStatusAt(cohort, now) === "COMPLETED") {
      throw new ActionError("This cohort is over, so it can't be cancelled.");
    }
    const cancelled = await tx.cohort.updateMany({
      where: { id: cohort.id, status: cohort.status },
      data: { status: "CANCELLED", cancelledAt: now, cancelReason: reason },
    });
    if (cancelled.count !== 1) throw new ActionError("The cohort changed meanwhile. Reload and retry.");
    // Without the notice each class has when it is cancelled alone: the one below says it for all of them.
    await tx.liveSession.updateMany({
      where: {
        cohortId: cohort.id,
        purpose: "COHORT_CLASS",
        status: "SCHEDULED",
        scheduledEndAt: { gt: now },
      },
      // The same moment as `cancelledAt`, by which `nextMomentCancelled` knows them.
      data: { status: "CANCELLED", updatedAt: now },
    });
    const name = `${cohort.course.product.title}, ${cohort.name}`;
    const people = await withRefunds(tx, await peopleInCohort(tx, cohort.id, now), now);
    const startsAt = await nextMomentCancelled(tx, cohort, now);
    await notify(tx, [
      ...people.map(({ userId, refund }) => ({
        userId,
        kind: "cohort-change" as const,
        startsAt,
        category: "LIVE" as const,
        title: `Cancelled: ${name}`,
        body: cancelledWords(reason, refund).join(" "),
        actionUrl: refund ? "/learn/orders" : "/learn",
      })),
      ...cohort.course.instructors
        .filter(({ userId }) => userId !== actor.actorId)
        .map(({ userId }) => ({
          userId,
          kind: "studio" as const,
          category: "LIVE" as const,
          title: `Cancelled: ${name}`,
          body: `The planned classes are called off, and the ${people.length === 1 ? "1 person" : `${people.length} people`} in it are told. The reason they read: ${reason}`,
        })),
    ]);
    if (people.some((p) => p.refund && !isLeftToBuyer(p.refund))) {
      await notifyStaff(tx, {
        category: "REFUND",
        title: `A cohort was cancelled: ${name}`,
        body: "The refund of each buyer who has not finished the course waits for your yes on the Refunds page.",
        actionUrl: "/admin/refunds",
      });
    }
    await writeAudit(tx, {
      ...actor,
      organizationId: cohort.organizationId,
      action: "cohort.cancelled",
      entityType: "Cohort",
      entityId: cohort.id,
      changes: [{ field: "status", before: cohort.status, after: "CANCELLED" }],
    });
    return true;
  }, CHANGE_TX_OPTIONS);
}
