import "server-only";

import type { Enrollment, Prisma } from "@/generated/prisma/client";
import type { EnrollmentGrantEndReason } from "@/generated/prisma/enums";
import { db } from "@/lib/db";

/**
 * The only writer of `EnrollmentGrant`. An enrollment is the learner's record on a course; each
 * grant is one reason they may open it. Sources are independent: a purchase, a licence and a
 * programme can hold the same enrollment open at once, and ending one never touches the others.
 * Readers use `accessGrantingEnrollmentWhere` (`enrollment.ts`).
 */

type Tx = Prisma.TransactionClient;

export type AccessSource =
  | { source: "PURCHASE"; orderItemId: string }
  | { source: "SUBSCRIPTION"; subscriptionId: string }
  | { source: "ORG_LICENSE"; licenseId: string }
  /** `licenseId` names the licence whose seat paid for the programme, so ending it ends the grant. */
  | { source: "PROGRAM"; programEnrollmentId: string; licenseId: string | null }
  | { source: "FREE" }
  | { source: "ADMIN_GRANT"; grantedById: string };

/** What identifies the one open grant of a source on an enrollment (the partial uniques in SQL). */
function openGrantKey(source: AccessSource): Prisma.EnrollmentGrantWhereInput {
  switch (source.source) {
    case "PURCHASE":
      return { source: "PURCHASE", orderItemId: source.orderItemId };
    case "SUBSCRIPTION":
      return { source: "SUBSCRIPTION", subscriptionId: source.subscriptionId };
    case "ORG_LICENSE":
      return { source: "ORG_LICENSE", licenseId: source.licenseId };
    case "PROGRAM":
      return { source: "PROGRAM", programEnrollmentId: source.programEnrollmentId };
    default:
      return { source: source.source };
  }
}

/**
 * Gives a learner access to a course (or one of its cohorts) from one source, creating the
 * enrollment on first access. Safe to repeat: the same source has at most one open grant, and
 * granting again only moves its expiry (a renewed subscription). After a revoke, granting adds a
 * new row, which is how buying again after a refund works. Progress and completion are untouched.
 */
export async function grantCourseAccess(
  tx: Tx,
  input: {
    userId: string;
    courseId: string;
    cohortId?: string | null;
    grant: AccessSource;
    /** Null means the grant does not expire. */
    expiresAt: Date | null;
  },
): Promise<Enrollment> {
  const now = new Date();
  if (input.expiresAt && input.expiresAt <= now) {
    throw new Error("cannot grant access that has already expired");
  }
  const where = {
    userId: input.userId,
    courseId: input.courseId,
    cohortId: input.cohortId ?? null,
  };

  let enrollment = await tx.enrollment.findFirst({ where });
  if (!enrollment) {
    const course = await tx.course.findUniqueOrThrow({
      where: { id: input.courseId },
      select: { organizationId: true },
    });
    // Skips when a concurrent grant created the row first; the read after it sees that row.
    await tx.enrollment.createMany({
      data: [{ ...where, sellerOrganizationId: course.organizationId }],
      skipDuplicates: true,
    });
    enrollment = await tx.enrollment.findFirstOrThrow({ where });
  }
  // Serialises grants on one enrollment, so find-then-write below cannot race the partial uniques.
  await tx.$queryRaw`SELECT "id" FROM "enrollments" WHERE "id" = ${enrollment.id}::uuid FOR UPDATE`;

  const open = await tx.enrollmentGrant.findFirst({
    where: { enrollmentId: enrollment.id, revokedAt: null, ...openGrantKey(input.grant) },
    select: { id: true, expiresAt: true, licenseId: true },
  });
  // What a grant is for never changes, so a programme now paid for by another licence gets a new one.
  const replaced =
    open !== null &&
    input.grant.source === "PROGRAM" &&
    open.licenseId !== input.grant.licenseId;
  if (replaced) {
    await tx.enrollmentGrant.updateMany({
      where: { id: open.id, revokedAt: null },
      data: { revokedAt: now, revokeReason: "LICENSE_ENDED" },
    });
  }
  if (!open || replaced) {
    await tx.enrollmentGrant.create({
      data: { enrollmentId: enrollment.id, ...input.grant, expiresAt: input.expiresAt },
    });
  } else if (open.expiresAt?.getTime() !== input.expiresAt?.getTime()) {
    await tx.enrollmentGrant.updateMany({
      where: { id: open.id, revokedAt: null },
      data: { expiresAt: input.expiresAt },
    });
  }
  return enrollment;
}

/** Which source is ending. A licence ends for everyone, or for one person whose seat was revoked. */
export type EndedSource =
  { orderItemId: string } | { subscriptionId: string } | { licenseId: string; userId?: string };

/** Revokes exactly the open grants of one source; every other grant on those enrollments stands. */
export async function revokeCourseAccess(
  tx: Tx,
  ended: EndedSource,
  reason: EnrollmentGrantEndReason,
): Promise<number> {
  const { count } = await tx.enrollmentGrant.updateMany({
    where:
      "licenseId" in ended
        ? {
            licenseId: ended.licenseId,
            ...(ended.userId ? { enrollment: { userId: ended.userId } } : {}),
            revokedAt: null,
          }
        : { ...ended, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: reason },
  });
  return count;
}

/**
 * Access to a course that costs nothing. Something a coupon made free is not: joining again would need the coupon again.
 */
export const freeGrantWhere = {
  revokedAt: null,
  OR: [{ source: "FREE" }, { source: "PURCHASE", orderItem: { unitAmountMinor: 0n } }],
} satisfies Prisma.EnrollmentGrantWhereInput;

/**
 * The student leaves a free course. Their progress and every other grant stay, and joining again adds a new grant to the
 * same enrollment. Returns how many grants ended: none when the course isn't theirs or isn't free.
 */
export async function leaveFreeCourse(userId: string, enrollmentId: string): Promise<number> {
  const { count } = await db.enrollmentGrant.updateMany({
    where: { enrollmentId, enrollment: { userId }, ...freeGrantWhere },
    data: { revokedAt: new Date(), revokeReason: "LEFT" },
  });
  return count;
}

/** Ends the grants of subscriptions that lapsed and are past the period that was paid for. */
export async function revokeLapsedSubscriptionAccess(now = new Date()): Promise<number> {
  const { count } = await db.enrollmentGrant.updateMany({
    where: {
      revokedAt: null,
      subscription: {
        status: { in: ["PAST_DUE", "CANCELLED", "EXPIRED"] },
        currentPeriodEnd: { lt: now },
      },
    },
    data: { revokedAt: now, revokeReason: "SUBSCRIPTION_ENDED" },
  });
  return count;
}

/** Gives a purchase its access back when its refund failed after access was revoked. */
export async function restorePurchaseAccess(tx: Tx, orderItemId: string): Promise<string | null> {
  const last = await tx.enrollmentGrant.findFirst({
    where: { orderItemId },
    orderBy: { createdAt: "desc" },
    select: {
      expiresAt: true,
      enrollment: { select: { id: true, userId: true, courseId: true, cohortId: true } },
    },
  });
  if (!last) return null;
  await grantCourseAccess(tx, {
    userId: last.enrollment.userId,
    courseId: last.enrollment.courseId,
    cohortId: last.enrollment.cohortId,
    grant: { source: "PURCHASE", orderItemId },
    expiresAt: last.expiresAt,
  });
  return last.enrollment.id;
}
