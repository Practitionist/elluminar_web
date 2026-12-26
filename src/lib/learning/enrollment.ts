import { db } from "@/lib/db";
import { ActionError } from "@/lib/safe-action";

/**
 * The one definition of "this enrolment grants access to the course", shared
 * by the pages (`resolveCourseAccess`) and every learner-side action, so a
 * learner can never be shown a course they then cannot act in, or the reverse.
 *
 * COMPLETED counts: finishing a course moves the enrolment out of ACTIVE, and
 * the learner keeps the course they finished — to rewatch, retake a quiz
 * within its attempt limit, or discuss. REVOKED (refunded) and EXPIRED never
 * count, and neither does an enrolment past `expiresAt` that the daily job has
 * not swept yet.
 */
export function accessGrantingEnrollmentWhere(now = new Date()) {
  return {
    status: { in: ["ACTIVE" as const, "COMPLETED" as const] },
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  };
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
