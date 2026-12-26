import "server-only";

import { db } from "@/lib/db";
import { issueProgramCredential } from "@/lib/credentials/issue";

/**
 * Rolls program progress up from the fanned-out enrollments/instances.
 * A program completes when every REQUIRED item is complete:
 *   COURSE item  → the enrollment the program grants, with completedAt
 *   PROJECT item → a ProjectInstance (program-attributed) with status PASSED
 * Completion issues the co-branded PROGRAM credential (idempotent).
 */
export async function recomputeProgramProgress(programEnrollmentId: string) {
  const pe = await db.programEnrollment.findUnique({
    where: { id: programEnrollmentId },
    include: {
      programCohort: { include: { program: { include: { items: true } } } },
      // A grant revoked with the seat no longer counts towards the program.
      enrollmentGrants: {
        where: { revokedAt: null },
        select: { enrollment: { select: { courseId: true, completedAt: true } } },
      },
      projectInstances: { select: { projectId: true, status: true } },
    },
  });
  if (!pe || pe.status === "DROPPED") return null;

  const required = pe.programCohort.program.items.filter((i) => i.required);
  if (required.length === 0) return null;

  const completedCourseIds = new Set(
    pe.enrollmentGrants
      .map((g) => g.enrollment)
      .filter((e) => e.completedAt)
      .map((e) => e.courseId),
  );
  const passedProjectIds = new Set(
    pe.projectInstances.filter((i) => i.status === "PASSED").map((i) => i.projectId),
  );

  const allDone = required.every((item) =>
    item.itemType === "COURSE"
      ? item.courseId != null && completedCourseIds.has(item.courseId)
      : item.projectId != null && passedProjectIds.has(item.projectId),
  );

  if (allDone && !pe.completedAt) {
    // Credential first — it's idempotent (unique-guarded), so if anything
    // here fails completedAt stays null and the next rollup heals the
    // sequence instead of being locked out by a half-completed enrollment.
    await issueProgramCredential(pe.id);
    await db.programEnrollment.updateMany({
      where: { id: pe.id, completedAt: null },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    return { completed: true };
  }

  if (!allDone && pe.status === "ENROLLED") {
    await db.programEnrollment.update({
      where: { id: pe.id },
      data: { status: "IN_PROGRESS" },
    });
  }
  return { completed: allDone };
}

/**
 * Rollups are best-effort side effects of lesson/project completion: the
 * whole body is guarded so a transient DB error can never fail the primary
 * action whose core writes already succeeded.
 */
async function rollup(lookup: () => Promise<string[]>) {
  try {
    for (const programEnrollmentId of await lookup()) {
      await recomputeProgramProgress(programEnrollmentId);
    }
  } catch (err) {
    console.error("[program rollup]", err);
  }
}

/** Rollup trigger for course completion: recompute every program that grants the course. */
export async function rollupCourseCompletion(enrollmentId: string) {
  await rollup(async () => {
    const grants = await db.enrollmentGrant.findMany({
      where: { enrollmentId, programEnrollmentId: { not: null }, revokedAt: null },
      select: { programEnrollmentId: true },
    });
    return grants.flatMap((g) => g.programEnrollmentId ?? []);
  });
}

/** Rollup trigger for project finalization. */
export async function rollupProjectCompletion(projectInstanceId: string) {
  await rollup(async () => {
    const run = await db.projectInstance.findUnique({
      where: { id: projectInstanceId },
      select: { programEnrollmentId: true },
    });
    return run?.programEnrollmentId ? [run.programEnrollmentId] : [];
  });
}
