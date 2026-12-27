import "server-only";

import { db } from "@/lib/db";
import {
  getActiveLearnerEntitlements,
  liveSubscriptionWhere,
  SUBSCRIPTION_GRACE_MS,
} from "@/lib/commerce/pricing";
import { canBeInContract } from "@/lib/enterprise/contract-items";
import { grantCourseAccess } from "@/lib/learning/access-grants";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";

import type { Prisma } from "@/generated/prisma/client";

/**
 * Access resolution for course content:
 *  1. an enrollment with a live grant (purchase, program, licence, subscription, staff), else
 *  2. an ACTIVATED seat on an in-window CATALOG license whose scope covers the
 *     course → a licence grant that expires with the license, else
 *  3. an active subscription with libraryAccess → a subscription grant.
 * A catalogue licence opens only what a contract may include (`contract-items.ts`).
 * CREDIT_POOL licenses never grant lazily — redemption spends money and is
 * always an explicit action (src/lib/enterprise/credit.ts).
 */
export async function resolveCourseAccess(userId: string, courseId: string) {
  const now = new Date();
  const existing = await db.enrollment.findFirst({
    // The same rule the learner actions apply (`requireActiveEnrollment`).
    where: { userId, courseId, ...accessGrantingEnrollmentWhere(now) },
    orderBy: { createdAt: "asc" },
  });
  if (existing) return { access: true as const, enrollment: existing };

  // The paths below grant from a bare course id. Without this gate a library
  // subscriber (or a seat on an unscoped catalog license) could enrol in any
  // course by id — a draft, another tenant's private programme.
  const course = await db.course.findUnique({
    where: { id: courseId },
    select: {
      product: { select: { status: true, visibility: true } },
      organizationId: true,
      organization: { select: { isPlatform: true } },
    },
  });
  if (!course) return { access: false as const, enrollment: null };
  // Taken off sale, it opens for nobody new. Someone who was in it keeps it when their
  // subscription or their organization's licence is renewed.
  if (course.product.status !== "PUBLISHED") {
    const wasIn = await db.enrollmentGrant.count({
      where: { source: { in: ["SUBSCRIPTION", "ORG_LICENSE"] }, enrollment: { userId, courseId } },
    });
    if (wasIn === 0) return { access: false as const, enrollment: null };
  }
  const publiclyListed = course.product.visibility === "MARKETPLACE";

  // CATALOG seat access (never CREDIT_POOL — those redeem explicitly).
  const seatWhere = {
    userId,
    status: "ACTIVATED",
    license: { kind: "CATALOG", status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now } },
  } satisfies Prisma.LicenseSeatWhereInput;
  const seats = await db.licenseSeat.findMany({
    where: seatWhere,
    include: {
      license: { include: { scopeItems: { where: { courseId }, select: { id: true } } } },
    },
    orderBy: { activatedAt: "desc" },
  });
  // scopeAll covers the public catalog; otherwise only the listed courses (none listed grants nothing).
  const seat = seats.find(
    (s) =>
      canBeInContract(course, s.license.organizationId) &&
      (s.license.scopeAll ? publiclyListed : s.license.scopeItems.length > 0),
  );
  if (seat) {
    const enrollment = await db.$transaction(async (tx) => {
      // Share locks: a seat being revoked or a licence being cancelled finishes first, and is then seen.
      await tx.$queryRaw`
        SELECT s."id" FROM "license_seats" s JOIN "licenses" l ON l."id" = s."license_id"
        WHERE s."id" = ${seat.id}::uuid FOR SHARE`;
      if (!(await tx.licenseSeat.findFirst({ where: { ...seatWhere, id: seat.id } }))) return null;
      return grantCourseAccess(tx, {
        userId,
        courseId,
        grant: { source: "ORG_LICENSE", licenseId: seat.licenseId },
        expiresAt: seat.license.endsAt,
      });
    });
    if (enrollment) return { access: true as const, enrollment };
  }

  const entitlements = await getActiveLearnerEntitlements(userId);
  if (entitlements?.libraryAccess && publiclyListed) {
    const enrollment = await db.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "subscriptions"
        WHERE "user_id" = ${userId}::uuid AND "status" IN ('ACTIVE', 'TRIALING')
        ORDER BY "created_at" DESC LIMIT 1 FOR SHARE`;
      const sub = locked
        ? await tx.subscription.findFirst({
            where: { id: locked.id, ...liveSubscriptionWhere(userId, now) },
          })
        : null;
      if (!sub?.currentPeriodEnd) return null;
      return grantCourseAccess(tx, {
        userId,
        courseId,
        grant: { source: "SUBSCRIPTION", subscriptionId: sub.id },
        // The renewal's own event moves the period; the grace is what `liveSubscriptionWhere` allows.
        expiresAt: new Date(sub.currentPeriodEnd.getTime() + SUBSCRIPTION_GRACE_MS),
      });
    });
    if (enrollment) return { access: true as const, enrollment };
  }
  return { access: false as const, enrollment: null };
}

export async function getActiveSubscriptionWithPlan(userId: string) {
  return db.subscription.findFirst({
    where: { userId, status: { in: ["ACTIVE", "TRIALING", "PAST_DUE", "PAUSED"] } },
    include: { plan: { include: { product: true } }, credits: { orderBy: { periodStart: "desc" } } },
    orderBy: { createdAt: "desc" },
  });
}
