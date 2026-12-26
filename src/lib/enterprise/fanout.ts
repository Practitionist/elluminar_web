import "server-only";

import { isProjectComingSoon } from "@/lib/commerce/project-availability";
import { db } from "@/lib/db";
import { grantCourseAccess } from "@/lib/learning/access-grants";

import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

export class ProgramCohortFullError extends Error {
  constructor(
    readonly enrolled: number,
    readonly capacity: number,
  ) {
    super(`Capacity exceeded: ${enrolled} enrolled, ${capacity} capacity.`);
    this.name = "ProgramCohortFullError";
  }
}

/**
 * Enrols seated learners into a program cohort, then fans each out to its courses and projects. The
 * cohort's row lock covers the count and the inserts, so two bulk enrolments cannot both take the
 * last places. A learner whose seat was revoked no longer counts, which frees the place.
 *
 * `comingSoon` names the projects nobody could be given yet; running it again gives them later.
 */
export async function enrollSeatsInProgramCohort(input: {
  programCohortId: string;
  seats: Array<{ id: string; userId: string }>;
}): Promise<{ enrolled: number; comingSoon: string[] }> {
  const enrollmentIds = await db.$transaction(async (tx) => {
    const [cohort] = await tx.$queryRaw<Array<{ organizationId: string; capacity: number | null }>>`
      SELECT "organization_id" AS "organizationId", "capacity"
      FROM "program_cohorts" WHERE "id" = ${input.programCohortId}::uuid FOR UPDATE`;
    if (!cohort) throw new Error("Program cohort not found.");

    const userIds = input.seats.map((s) => s.userId);
    if (cohort.capacity != null) {
      const others = await tx.programEnrollment.count({
        where: {
          programCohortId: input.programCohortId,
          userId: { notIn: userIds },
          status: { not: "DROPPED" },
          OR: [{ licenseSeatId: null }, { licenseSeat: { status: { not: "REVOKED" } } }],
        },
      });
      if (others + new Set(userIds).size > cohort.capacity) {
        throw new ProgramCohortFullError(others, cohort.capacity);
      }
    }
    await tx.programEnrollment.createMany({
      data: input.seats.map((seat) => ({
        organizationId: cohort.organizationId,
        programCohortId: input.programCohortId,
        userId: seat.userId,
        licenseSeatId: seat.id,
        status: "ENROLLED" as const,
      })),
      skipDuplicates: true,
    });
    const rows = await tx.programEnrollment.findMany({
      where: { programCohortId: input.programCohortId, userId: { in: userIds } },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  });
  const comingSoon = new Set<string>();
  for (const id of enrollmentIds) {
    for (const title of (await syncProgramFanout(id)).comingSoon) comingSoon.add(title);
  }
  return { enrolled: enrollmentIds.length, comingSoon: [...comingSoon] };
}

/**
 * Materializes a program enrollment into a course grant and a project run per item. Idempotent and
 * re-runnable: items added to the program later, or access lost with a revoked seat that was given
 * back, are filled in by running it again.
 *
 * A program's grant stands beside any the learner already holds, so a purchase keeps its lifetime
 * access and the program's window ends only the program's own. Learners seated through a licence get
 * nothing once the seat or the licence has ended.
 *
 * A project that is not available yet is left out and named in the result, so the learner still gets
 * everything else that was paid for.
 */
export async function syncProgramFanout(programEnrollmentId: string) {
  return db.$transaction((tx) => syncInTx(tx, programEnrollmentId), {
    timeout: 15_000,
    maxWait: 5_000,
  });
}

async function syncInTx(tx: Tx, programEnrollmentId: string) {
  // Serialises two syncs of one learner, and share-locks what pays for them so a revoke or a
  // cancellation in progress is seen rather than raced.
  await tx.$queryRaw`SELECT "id" FROM "program_enrollments" WHERE "id" = ${programEnrollmentId}::uuid FOR UPDATE`;
  await tx.$queryRaw`
    SELECT s."id" FROM "program_enrollments" pe
    JOIN "license_seats" s ON s."id" = pe."license_seat_id"
    JOIN "org_licenses" l ON l."id" = s."license_id"
    WHERE pe."id" = ${programEnrollmentId}::uuid FOR SHARE OF s, l`;

  const pe = await tx.programEnrollment.findUniqueOrThrow({
    where: { id: programEnrollmentId },
    include: {
      programCohort: {
        include: {
          program: {
            include: {
              items: {
                orderBy: { position: "asc" },
                include: {
                  project: {
                    select: {
                      organizationId: true,
                      title: true,
                      tier: true,
                      defenseRequired: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
      licenseSeat: { include: { license: true } },
    },
  });

  const now = new Date();
  const seat = pe.licenseSeat;
  const expiresAt = seat?.license.endsAt ?? pe.programCohort.endsAt ?? null;
  const paidFor = !seat || (seat.status === "ACTIVATED" && seat.license.status === "ACTIVE");
  if (!paidFor || pe.status === "DROPPED" || (expiresAt && expiresAt <= now)) {
    return { created: 0, comingSoon: [] };
  }
  // Names the licence paying for it, so ending the seat or the licence finds exactly these.
  const orgLicenseId = seat?.licenseId ?? null;

  let created = 0;
  const comingSoon: string[] = [];
  for (const item of pe.programCohort.program.items) {
    if (item.itemType === "COURSE" && item.courseId) {
      const open = await tx.enrollmentGrant.count({
        where: {
          programEnrollmentId: pe.id,
          enrollment: { courseId: item.courseId },
          revokedAt: null,
        },
      });
      await grantCourseAccess(tx, {
        userId: pe.userId,
        courseId: item.courseId,
        grant: { source: "PROGRAM", programEnrollmentId: pe.id, orgLicenseId },
        expiresAt,
      });
      if (open === 0) created += 1;
    }

    if (item.itemType === "PROJECT" && item.projectId && item.project) {
      // A personal purchase of the same project stays separate — program capstones are reviewed
      // within the program. A withdrawn run is not picked up again: a new one starts.
      const existing = await tx.projectInstance.findFirst({
        where: {
          programEnrollmentId: pe.id,
          projectId: item.projectId,
          status: { not: "WITHDRAWN" },
        },
        select: { id: true },
      });
      if (!existing && isProjectComingSoon(item.project)) {
        comingSoon.push(item.project.title);
      } else if (!existing) {
        await tx.projectInstance.create({
          data: {
            organizationId: item.project.organizationId,
            projectId: item.projectId,
            userId: pe.userId,
            source: "PROGRAM",
            programEnrollmentId: pe.id,
            orgLicenseId,
            requestedMentorLevel: null,
          },
        });
        created += 1;
      }
    }
  }

  if (created > 0) {
    await tx.programEnrollment.updateMany({
      where: { id: pe.id, status: "ENROLLED" },
      data: { status: "IN_PROGRESS" },
    });
  }
  return { created, comingSoon };
}
