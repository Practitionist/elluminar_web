import "server-only";

import { db } from "@/lib/db";
import { issueProgramCredential } from "@/lib/credentials/issue";
import { TAKEN_BACK_WHERE } from "@/lib/credentials/revoke";

/**
 * Rolls program progress up from the fanned-out enrollments/runs.
 * A program completes when every REQUIRED item is complete:
 *   COURSE item  → the enrollment the program grants, with completedAt
 *   PROJECT item → a ProjectRun (program-attributed) with status PASSED
 * Work whose certificate our staff took back counts for neither.
 * Completion issues the co-branded PROGRAM credential (idempotent).
 */
export async function recomputeProgramProgress(programEnrollmentId: string) {
  const pe = await db.programEnrollment.findUnique({
    where: { id: programEnrollmentId },
    include: {
      programGroup: { include: { program: { include: { items: true } } } },
      // A grant revoked with the seat no longer counts towards the program.
      enrollmentGrants: {
        where: { revokedAt: null },
        select: { enrollment: { select: { courseId: true, completedAt: true } } },
      },
      projectRuns: { select: { id: true, projectId: true, status: true } },
    },
  });
  if (!pe || pe.status === "DROPPED") return null;

  const required = pe.programGroup.program.items.filter((i) => i.required);
  if (required.length === 0) return null;

  const takenBack = await db.credential.findMany({
    where: { userId: pe.userId, ...TAKEN_BACK_WHERE },
    select: { courseId: true, projectRunId: true },
  });
  const completedCourseIds = new Set(
    pe.enrollmentGrants
      .map((g) => g.enrollment)
      .filter((e) => e.completedAt && !takenBack.some((c) => c.courseId === e.courseId))
      .map((e) => e.courseId),
  );
  const passedProjectIds = new Set(
    pe.projectRuns
      .filter((i) => i.status === "PASSED" && !takenBack.some((c) => c.projectRunId === i.id))
      .map((i) => i.projectId),
  );

  const allDone = required.every((item) =>
    (item.productType === "COURSE" ? completedCourseIds : passedProjectIds).has(item.productId),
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
export async function rollupProjectCompletion(projectRunId: string) {
  await rollup(async () => {
    const run = await db.projectRun.findUnique({
      where: { id: projectRunId },
      select: { programEnrollmentId: true },
    });
    return run?.programEnrollmentId ? [run.programEnrollmentId] : [];
  });
}
