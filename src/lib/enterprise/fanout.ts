import "server-only";

import { isProjectComingSoon } from "@/lib/commerce/project-availability";
import { db } from "@/lib/db";
import { grantCourseAccess } from "@/lib/learning/access-grants";
import { isUnfinishedRun, UNFINISHED_RUN_STATUSES } from "@/lib/learning/project-runs";
import { runTerms, runTermsSelect } from "@/lib/learning/review-rounds";

import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

/** Many statements per learner at a network hop each: Prisma's 5 s default is too tight. */
const FANOUT_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

export class ProgramCohortFullError extends Error {
  constructor(
    readonly enrolled: number,
    readonly capacity: number,
  ) {
    super(`Capacity exceeded: ${enrolled} enrolled, ${capacity} capacity.`);
    this.name = "ProgramCohortFullError";
  }
}

/** Some of the seats already have their one enrolment in this programme, in another cohort. */
export class SeatEnrolledElsewhereError extends Error {
  constructor(readonly seatIds: string[]) {
    super(
      seatIds.length === 1
        ? "One of these students is already in another cohort of this program. Move them instead of enrolling them again."
        : `${seatIds.length} of these students are already in another cohort of this program. Move them instead of enrolling them again.`,
    );
    this.name = "SeatEnrolledElsewhereError";
  }
}

/** A refusal to move a learner, in words for the organization's admin. */
export class CohortMoveError extends Error {}

type LeftOutProject = { id: string; title: string };

export type FanoutResult = {
  /** Projects nobody could be given yet; running it again gives them later. */
  comingSoon: LeftOutProject[];
  /** Projects whose mentored run was already used up under the licence (`mentoredRunAvailable`). */
  runsUsedUp: LeftOutProject[];
};

/**
 * Locks the licences, in id order. Everything that hands out what a licence paid for takes this lock
 * first, then program cohorts, then the program enrolment, then the seat.
 */
export async function lockLicenses(tx: Tx, licenseIds: string[]) {
  for (const id of [...new Set(licenseIds)].sort()) {
    await tx.$queryRaw`SELECT "id" FROM "org_licenses" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }
}

async function lockProgramCohort(tx: Tx, programCohortId: string) {
  const [cohort] = await tx.$queryRaw<
    Array<{ organizationId: string; programId: string; capacity: number | null }>
  >`
    SELECT "organization_id" AS "organizationId", "program_id" AS "programId", "capacity"
    FROM "program_cohorts" WHERE "id" = ${programCohortId}::uuid FOR UPDATE`;
  if (!cohort) throw new Error("Program cohort not found.");
  return cohort;
}

/** Refuses when these people do not fit beside the others. The caller holds the cohort's lock. */
async function requireCohortCapacity(
  tx: Tx,
  programCohortId: string,
  capacity: number | null,
  userIds: string[],
) {
  if (capacity == null) return;
  const others = await tx.programEnrollment.count({
    where: {
      programCohortId,
      userId: { notIn: userIds },
      status: { not: "DROPPED" },
      OR: [{ licenseSeatId: null }, { licenseSeat: { status: { not: "REVOKED" } } }],
    },
  });
  if (others + new Set(userIds).size > capacity) throw new ProgramCohortFullError(others, capacity);
}

/**
 * Enrols seated learners into a program cohort, then fans each out to its courses and projects. The
 * cohort's row lock covers the count and the inserts, so two bulk enrolments cannot both take the
 * last places. A learner whose seat was revoked no longer counts, which frees the place.
 *
 * One seat pays for one enrolment in the programme: a seat already enrolled in another cohort is
 * refused, and `moveSeatToProgramCohort` moves it. A learner who is in this cohort already, under
 * another licence, is paid for from now on by the licence that ends last, so renewing gives access.
 */
export async function enrollSeatsInProgramCohort(input: {
  programCohortId: string;
  seats: Array<{ id: string; userId: string }>;
}): Promise<FanoutResult & { enrolled: number }> {
  const enrollmentIds = await db.$transaction(async (tx) => {
    const seatIds = input.seats.map((s) => s.id);
    const licenceIds = await tx.licenseSeat.findMany({
      where: { id: { in: seatIds } },
      select: { licenseId: true },
    });
    // The licence's lock is what stops two cohorts from enrolling the same seat at once.
    await lockLicenses(
      tx,
      licenceIds.map((s) => s.licenseId),
    );
    const cohort = await lockProgramCohort(tx, input.programCohortId);

    const elsewhere = await tx.programEnrollment.findMany({
      where: {
        licenseSeatId: { in: seatIds },
        programCohortId: { not: input.programCohortId },
        programCohort: { programId: cohort.programId },
        status: { not: "DROPPED" },
      },
      select: { licenseSeatId: true },
    });
    if (elsewhere.length > 0) {
      throw new SeatEnrolledElsewhereError(elsewhere.flatMap((e) => e.licenseSeatId ?? []));
    }

    const userIds = input.seats.map((s) => s.userId);
    await requireCohortCapacity(tx, input.programCohortId, cohort.capacity, userIds);

    // Longest licence first: it is the one that pays when a learner brings two seats.
    const seats = await tx.licenseSeat.findMany({
      where: { id: { in: seatIds }, userId: { not: null } },
      orderBy: [{ license: { endsAt: "desc" } }, { id: "asc" }],
      select: { id: true, userId: true, license: { select: { endsAt: true } } },
    });
    await tx.programEnrollment.createMany({
      data: seats.map((seat) => ({
        organizationId: cohort.organizationId,
        programCohortId: input.programCohortId,
        userId: seat.userId!,
        licenseSeatId: seat.id,
        status: "ENROLLED" as const,
      })),
      skipDuplicates: true,
    });
    const rows = await tx.programEnrollment.findMany({
      where: { programCohortId: input.programCohortId, userId: { in: userIds } },
      select: {
        id: true,
        userId: true,
        licenseSeatId: true,
        licenseSeat: {
          select: { status: true, license: { select: { status: true, endsAt: true } } },
        },
      },
    });
    for (const row of rows) {
      const seat = seats.find((s) => s.userId === row.userId);
      const current = row.licenseSeat;
      if (!seat || seat.id === row.licenseSeatId) continue;
      const currentPays = current?.status === "ACTIVATED" && current.license.status === "ACTIVE";
      if (currentPays && current.license.endsAt >= seat.license.endsAt) continue;
      await tx.programEnrollment.updateMany({
        where: { id: row.id, licenseSeatId: row.licenseSeatId },
        data: { licenseSeatId: seat.id },
      });
    }
    return rows.map((r) => r.id);
  }, FANOUT_TX_OPTIONS);

  const comingSoon = new Map<string, LeftOutProject>();
  const runsUsedUp = new Map<string, LeftOutProject>();
  for (const id of enrollmentIds) {
    const result = await syncProgramFanout(id);
    for (const project of result.comingSoon) comingSoon.set(project.id, project);
    for (const project of result.runsUsedUp) runsUsedUp.set(project.id, project);
  }
  return {
    enrolled: enrollmentIds.length,
    comingSoon: [...comingSoon.values()],
    runsUsedUp: [...runsUsedUp.values()],
  };
}

/**
 * Moves a seated learner to another cohort of the same programme. The enrolment itself moves, so the
 * project runs, course access and progress that hang from it stay as they are.
 */
export async function moveSeatToProgramCohort(input: {
  organizationId: string;
  seatId: string;
  programCohortId: string;
  /** Written in the same transaction, with where the learner was. */
  audit: (tx: Tx, move: { programEnrollmentId: string; fromCohortId: string }) => Promise<void>;
}): Promise<FanoutResult> {
  const { organizationId, seatId, programCohortId } = input;
  const programEnrollmentId = await db.$transaction(async (tx) => {
    const seat = await tx.licenseSeat.findFirst({
      where: { id: seatId, organizationId, status: "ACTIVATED", license: { status: "ACTIVE" } },
      select: { licenseId: true },
    });
    if (!seat) throw new CohortMoveError("Pick a student with an active seat.");
    await lockLicenses(tx, [seat.licenseId]);
    const target = await tx.programCohort.findFirst({
      where: { id: programCohortId, organizationId },
      select: { programId: true },
    });
    if (!target) throw new CohortMoveError("Cohort not found.");
    const enrollment = await tx.programEnrollment.findFirst({
      where: {
        licenseSeatId: seatId,
        organizationId,
        programCohort: { programId: target.programId },
        status: { in: ["ENROLLED", "IN_PROGRESS"] },
      },
      select: { id: true, userId: true, programCohortId: true },
    });
    if (!enrollment) {
      throw new CohortMoveError("This student has no unfinished enrolment in this program to move.");
    }
    if (enrollment.programCohortId === programCohortId) {
      throw new CohortMoveError("This student is already in that cohort.");
    }
    // Only the cohort that gains a person is counted, so only it is locked.
    const { capacity } = await lockProgramCohort(tx, programCohortId);
    await requireCohortCapacity(tx, programCohortId, capacity, [enrollment.userId]);
    const taken = await tx.programEnrollment.count({
      where: { programCohortId, userId: enrollment.userId },
    });
    if (taken > 0) throw new CohortMoveError("This student already has a place in that cohort.");
    const moved = await tx.programEnrollment.updateMany({
      where: {
        id: enrollment.id,
        programCohortId: enrollment.programCohortId,
        status: { in: ["ENROLLED", "IN_PROGRESS"] },
      },
      data: { programCohortId },
    });
    if (moved.count !== 1) {
      throw new CohortMoveError("The enrolment changed meanwhile. Reload and retry.");
    }
    await input.audit(tx, {
      programEnrollmentId: enrollment.id,
      fromCohortId: enrollment.programCohortId,
    });
    return enrollment.id;
  }, FANOUT_TX_OPTIONS);
  return syncProgramFanout(programEnrollmentId);
}

/**
 * Whether a programme licence still pays for a mentored run of this project for this learner. The
 * caller holds the licence's lock.
 *
 * A licence of N seats pays for at most N mentored runs of each project in the programme, however
 * often seats are revoked, given back or passed on. A withdrawn run counts once a mentor was on it when
 * it started, because from then on it costs mentor fees, or once a mentor review was completed, because
 * the kickoff can get a new time later; one withdrawn earlier cost nothing and gives its place back. For the same reason a learner whose run was used does not start a second one
 * by losing the seat and getting it again.
 */
async function mentoredRunAvailable(
  tx: Tx,
  input: { orgLicenseId: string; projectId: string; userId: string },
): Promise<boolean> {
  const { orgLicenseId, projectId, userId } = input;
  const [row] = await tx.$queryRaw<Array<{ seats: number; used: number; usedByLearner: number }>>`
    SELECT l."seats",
           count(i."id")::int AS "used",
           (count(i."id") FILTER (WHERE i."user_id" = ${userId}::uuid))::int AS "usedByLearner"
    FROM "org_licenses" l
    LEFT JOIN "project_instances" i
      ON i."org_license_id" = l."id" AND i."project_id" = ${projectId}::uuid
     AND (i."status" <> 'WITHDRAWN' OR EXISTS (
           SELECT 1 FROM "mentor_assignments" a
            WHERE a."project_instance_id" = i."id"
              AND coalesce(i."student_missed_kickoff_at", i."mentor_kickoff_at") IS NOT NULL
              AND (a."unassigned_at" IS NULL OR
                   a."unassigned_at" >= coalesce(i."student_missed_kickoff_at", i."mentor_kickoff_at")))
          OR EXISTS (
           SELECT 1 FROM "project_reviews" r
            WHERE r."project_instance_id" = i."id"
              AND r."kind" <> 'AI_FIRST_PASS' AND r."status" = 'COMPLETED'))
    WHERE l."id" = ${orgLicenseId}::uuid
    GROUP BY l."id"`;
  return row !== undefined && row.usedByLearner === 0 && row.used < row.seats;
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
 * A project that is not available yet, or whose mentored run the licence has already paid for, is left
 * out and named in the result, so the learner still gets everything else that was paid for.
 */
export async function syncProgramFanout(programEnrollmentId: string) {
  return db.$transaction((tx) => syncInTx(tx, programEnrollmentId), FANOUT_TX_OPTIONS);
}

async function syncInTx(
  tx: Tx,
  programEnrollmentId: string,
): Promise<FanoutResult & { created: number }> {
  // The licence's lock serialises the count of its mentored runs, the enrolment's serialises two syncs
  // of one learner, and the seat's share lock makes a revoke in progress seen rather than raced.
  const paidBy = await tx.programEnrollment.findUniqueOrThrow({
    where: { id: programEnrollmentId },
    select: { licenseSeat: { select: { licenseId: true } } },
  });
  const lockedLicenseId = paidBy.licenseSeat?.licenseId ?? null;
  if (lockedLicenseId) await lockLicenses(tx, [lockedLicenseId]);
  await tx.$queryRaw`SELECT "id" FROM "program_enrollments" WHERE "id" = ${programEnrollmentId}::uuid FOR UPDATE`;
  await tx.$queryRaw`
    SELECT s."id" FROM "program_enrollments" pe
    JOIN "license_seats" s ON s."id" = pe."license_seat_id"
    WHERE pe."id" = ${programEnrollmentId}::uuid FOR SHARE OF s`;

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
                      status: true,
                      ...runTermsSelect,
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
    return { created: 0, comingSoon: [], runsUsedUp: [] };
  }
  // Names the licence paying for it, so ending the seat or the licence finds exactly these.
  const orgLicenseId = seat?.licenseId ?? null;
  if (orgLicenseId !== lockedLicenseId) {
    throw new Error("the licence paying for this enrolment changed meanwhile; run it again");
  }
  const runAvailable = async (projectId: string) =>
    !orgLicenseId || mentoredRunAvailable(tx, { orgLicenseId, projectId, userId: pe.userId });

  let created = 0;
  const comingSoon: LeftOutProject[] = [];
  const runsUsedUp: LeftOutProject[] = [];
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
        select: { id: true, status: true, orgLicenseId: true },
      });
      if (existing) {
        // The licence that pays now takes over an unfinished run, so the old one's end does not
        // withdraw it. With no run left to give, the run stays with the licence that started it.
        if (
          existing.orgLicenseId !== orgLicenseId &&
          isUnfinishedRun(existing.status) &&
          (await runAvailable(item.projectId))
        ) {
          await tx.projectInstance.updateMany({
            where: { id: existing.id, status: { in: UNFINISHED_RUN_STATUSES } },
            data: { orgLicenseId },
          });
        }
      } else if (isProjectComingSoon(item.project) || item.project.status !== "PUBLISHED") {
        // Staff have not approved what it holds now, or it was taken off the catalogue.
        comingSoon.push({ id: item.projectId, title: item.project.title });
      } else if (!(await runAvailable(item.projectId))) {
        runsUsedUp.push({ id: item.projectId, title: item.project.title });
      } else {
        await tx.projectInstance.create({
          data: {
            organizationId: item.project.organizationId,
            projectId: item.projectId,
            userId: pe.userId,
            source: "PROGRAM",
            programEnrollmentId: pe.id,
            orgLicenseId,
            requestedMentorLevel: null,
            ...runTerms(item.project),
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
  return { created, comingSoon, runsUsedUp };
}
