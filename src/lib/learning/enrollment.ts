import { db } from "@/lib/db";
import { ActionError } from "@/lib/safe-action";

/** A grant that gives access at `now`: started, not expired, not revoked. */
export function liveGrantWhere(now = new Date()) {
  return {
    revokedAt: null,
    startsAt: { lte: now },
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  };
}

/** `liveGrantWhere` for a grant already in memory. */
export function isGrantLive(
  grant: { startsAt: Date; expiresAt: Date | null; revokedAt: Date | null },
  now = new Date(),
) {
  return (
    grant.revokedAt === null &&
    grant.startsAt <= now &&
    (grant.expiresAt === null || grant.expiresAt > now)
  );
}

/**
 * The one definition of "this enrolment grants access to the course": at least one of its grants is
 * live. Shared by the pages (`resolveCourseAccess`) and every learner-side action, so a learner can
 * never be shown a course they then cannot act in, or the reverse. A finished course stays open for
 * as long as a grant does; completion is progress, not access.
 */
export function accessGrantingEnrollmentWhere(now = new Date()) {
  return { grants: { some: liveGrantWhere(now) } };
}

/** The learner's access-granting enrolment for a course, or an actionable error. */
export async function requireActiveEnrollment(
  userId: string,
  courseId: string,
  message = "You're not enrolled in this course.",
) {
  const enrollment = await db.enrollment.findFirst({
    where: { userId, courseId, ...accessGrantingEnrollmentWhere() },
    orderBy: { createdAt: "asc" },
  });
  if (!enrollment) throw new ActionError(message);
  return enrollment;
}
