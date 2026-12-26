import "server-only";

import { db } from "@/lib/db";
import { getActiveLearnerEntitlements, liveSubscriptionWhere } from "@/lib/commerce/pricing";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { isUniqueViolationOn } from "@/lib/prisma-error";

/**
 * Access resolution for course content:
 *  1. an ACTIVE, unexpired enrollment (purchase, program, license, grant), else
 *  2. an ACTIVATED seat on an in-window CATALOG license whose scope covers the
 *     course → lazy Enrollment(source ORG_LICENSE, expires with the license), else
 *  3. an active subscription with libraryAccess → lazy Enrollment(SUBSCRIPTION).
 * CREDIT_POOL licenses never grant lazily — redemption spends money and is
 * always an explicit action (src/lib/enterprise/credit.ts).
 */
export async function resolveCourseAccess(userId: string, courseId: string) {
  const now = new Date();
  const existing = await db.enrollment.findFirst({
    // ACTIVE or COMPLETED and unexpired — the same rule the learner actions
    // apply (`requireActiveEnrollment`). COMPLETED matters here as well: a
    // finished course must not hand out a second, lazily created enrollment.
    where: { userId, courseId, ...accessGrantingEnrollmentWhere(now) },
    orderBy: { createdAt: "asc" },
  });
  if (existing) return { access: true as const, enrollment: existing };

  // The paths below CREATE an enrollment from a bare course id. Without this
  // gate a library subscriber (or a seat on an unscoped catalog license) could
  // enrol in any course by id — a draft, another tenant's private programme.
  const course = await db.course.findUnique({
    where: { id: courseId },
    select: { status: true, visibility: true, organizationId: true },
  });
  if (!course || course.status !== "PUBLISHED") return { access: false as const, enrollment: null };
  const publiclyListed = course.visibility === "MARKETPLACE";

  // CATALOG seat access (never CREDIT_POOL — those redeem explicitly).
  const seat = await db.licenseSeat.findFirst({
    where: {
      userId,
      status: "ACTIVATED",
      license: {
        kind: "CATALOG",
        status: "ACTIVE",
        startsAt: { lte: now },
        endsAt: { gte: now },
      },
    },
    include: {
      license: { include: { scopeItems: { where: { courseId }, select: { id: true } } } },
    },
    orderBy: { activatedAt: "desc" },
  });
  if (seat) {
    // scopeAll covers the public catalog; otherwise only the listed courses (none listed grants nothing).
    const covered = seat.license.scopeAll ? publiclyListed : seat.license.scopeItems.length > 0;
    if (covered) {
      const enrollment = await grantSelfPacedEnrollment(userId, courseId, course.organizationId, {
        source: "ORG_LICENSE",
        orgLicenseId: seat.licenseId,
        subscriptionId: null,
        expiresAt: seat.license.endsAt,
      });
      return { access: true as const, enrollment };
    }
  }

  const entitlements = await getActiveLearnerEntitlements(userId);
  if (entitlements?.libraryAccess && publiclyListed) {
    const sub = await db.subscription.findFirst({
      where: liveSubscriptionWhere(userId, now),
      orderBy: { createdAt: "desc" },
    });
    if (sub) {
      const enrollment = await grantSelfPacedEnrollment(userId, courseId, course.organizationId, {
        source: "SUBSCRIPTION",
        orgLicenseId: null,
        subscriptionId: sub.id,
        expiresAt: sub.currentPeriodEnd,
      });
      return { access: true as const, enrollment };
    }
  }
  return { access: false as const, enrollment: null };
}

/**
 * Lazily grants the learner's self-paced (cohort-less) enrollment. (user,
 * course, cohort) is unique with NULLS NOT DISTINCT, so a learner who once held
 * the course (an expired subscription or licence, a refund) already has the one
 * row there can be: that row is reactivated by compare-and-swap on the values
 * we read, as `enterprise/fanout.ts` does, and created only when none exists.
 * Progress and completion history stay on the row. A concurrent request that
 * creates or reactivates the row first wins; we re-read and use its row.
 */
async function grantSelfPacedEnrollment(
  userId: string,
  courseId: string,
  organizationId: string,
  grant: {
    source: "ORG_LICENSE" | "SUBSCRIPTION";
    orgLicenseId: string | null;
    subscriptionId: string | null;
    expiresAt: Date | null;
  },
) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const now = new Date();
    const occupied = await db.enrollment.findFirst({
      where: { userId, courseId, cohortId: null },
    });
    if (!occupied) {
      try {
        return await db.enrollment.create({
          data: { organizationId, userId, courseId, ...grant },
        });
      } catch (err) {
        if (!isUniqueViolationOn(err, "userId", "courseId")) throw err;
        continue; // a concurrent request created it — re-read
      }
    }
    if (grantsAccess(occupied, now)) return occupied;

    const reactivated = await db.enrollment.updateMany({
      where: { id: occupied.id, status: occupied.status, expiresAt: occupied.expiresAt },
      data: {
        ...grant,
        status: occupied.completedAt ? "COMPLETED" : "ACTIVE",
        orderItemId: null,
        activatedAt: now,
      },
    });
    if (reactivated.count === 1) {
      return db.enrollment.findUniqueOrThrow({ where: { id: occupied.id } });
    }
  }
  throw new Error(`could not settle the enrollment for user ${userId} on course ${courseId}`);
}

function grantsAccess(e: { status: string; expiresAt: Date | null }, now: Date) {
  return (
    (e.status === "ACTIVE" || e.status === "COMPLETED") && (e.expiresAt === null || e.expiresAt > now)
  );
}

export async function getActiveSubscriptionWithPlan(userId: string) {
  return db.subscription.findFirst({
    where: { userId, status: { in: ["ACTIVE", "TRIALING", "PAST_DUE", "PAUSED"] } },
    include: { plan: true, credits: { orderBy: { periodStart: "desc" } } },
    orderBy: { createdAt: "desc" },
  });
}
