import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { issueCourseCredentialIfEarned } from "@/lib/credentials/issue";
import { db } from "@/lib/db";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";

/**
 * Lesson and course progress. It only moves forward: a repeat, a late grade or an edit to the course
 * never takes a completion away.
 */

type Client = Prisma.TransactionClient;

/** Marks a lesson completed once. A later call keeps the first completion time. */
export async function completeLesson(client: Client, enrollmentId: string, lessonId: string) {
  const data = { status: "COMPLETED" as const, completedAt: new Date() };
  await client.lessonProgress.createMany({
    data: [{ enrollmentId, lessonId, ...data }],
    skipDuplicates: true,
  });
  await client.lessonProgress.updateMany({
    where: { enrollmentId, lessonId, status: { not: "COMPLETED" } },
    data,
  });
}

/** Records that a lesson was opened or watched, without reopening a completed one. */
export async function startLesson(client: Client, enrollmentId: string, lessonId: string) {
  await client.lessonProgress.createMany({
    data: [{ enrollmentId, lessonId, status: "IN_PROGRESS" }],
    skipDuplicates: true,
  });
  await client.lessonProgress.updateMany({
    where: { enrollmentId, lessonId, status: "NOT_STARTED" },
    data: { status: "IN_PROGRESS" },
  });
}

/**
 * Recomputes cached progress (basis points); completes the course + issues the certificate at 100%.
 * The stored figure is only ever raised, in the write itself, so neither a lesson the instructor
 * added or removed nor a slower concurrent recount can lower it.
 *
 * Only for an enrolment that grants access, checked again in the write itself: work graded after a
 * refund or an expiry must not complete the course. Such an enrolment is left exactly as it is.
 */
export async function refreshCourseProgress(enrollmentId: string) {
  const enrollment = await db.enrollment.findFirst({
    where: { id: enrollmentId, ...accessGrantingEnrollmentWhere() },
  });
  if (!enrollment) return 0;
  const [totalLessons, completed] = await Promise.all([
    db.lesson.count({ where: { courseId: enrollment.courseId, archivedAt: null } }),
    // Only this course's lessons count: a progress row for a lesson of another
    // course must not push the numerator to 100% and issue the certificate.
    db.lessonProgress.count({
      where: {
        enrollmentId,
        status: "COMPLETED",
        lesson: { courseId: enrollment.courseId, archivedAt: null },
      },
    }),
  ]);
  const progressBps = totalLessons === 0 ? 0 : Math.round((completed * 10000) / totalLessons);

  const { count } = await db.enrollment.updateMany({
    where: { id: enrollmentId, ...accessGrantingEnrollmentWhere() },
    data: { lastActivityAt: new Date() },
  });
  if (count !== 1) return enrollment.progressBps;
  await db.enrollment.updateMany({
    where: {
      id: enrollmentId,
      progressBps: { lt: progressBps },
      ...accessGrantingEnrollmentWhere(),
    },
    data: { progressBps },
  });

  if (totalLessons > 0 && completed >= totalLessons) {
    const first = await db.enrollment.updateMany({
      where: { id: enrollmentId, completedAt: null, ...accessGrantingEnrollmentWhere() },
      data: { completedAt: new Date() },
    });
    if (first.count === 1) {
      await issueCourseCredentialIfEarned(enrollmentId);
      // Program rollup: a completed course may complete a program.
      const { rollupCourseCompletion } = await import("@/lib/enterprise/program-progress");
      await rollupCourseCompletion(enrollmentId);
    }
  }
  return Math.max(enrollment.progressBps, progressBps);
}
