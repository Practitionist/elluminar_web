import "server-only";

import { isProjectComingSoon } from "@/lib/commerce/project-availability";
import { db } from "@/lib/db";
import { canBeInContract, contractItemSelect } from "@/lib/enterprise/contract-items";
import { grantCourseAccess } from "@/lib/learning/access-grants";
import { isUnfinishedRun, UNFINISHED_RUN_STATUSES } from "@/lib/learning/project-runs";

import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

/** Many statements per learner at a network hop each: Prisma's 5 s default is too tight. */
const FANOUT_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

export class ProgramGroupFullError extends Error {
  constructor(
    readonly enrolled: number,
    readonly capacity: number,
  ) {
    super(`Capacity exceeded: ${enrolled} enrolled, ${capacity} capacity.`);
    this.name = "ProgramGroupFullError";
  }
}

/** Some of the seats already have their one enrolment in this programme, in another group. */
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
export class GroupMoveError extends Error {}

type LeftOutItem = { id: string; title: string };

export type FanoutResult = {
  /** Items nobody could be given yet, also those a contract may not include (`contract-items.ts`); running it again gives them later. */
  comingSoon: LeftOutItem[];
  /** Projects whose mentored run was already used up under the licence (`mentoredRunAvailable`). */
  runsUsedUp: LeftOutItem[];
};

/**
 * Locks the licences, in id order. Everything that hands out what a licence paid for takes this lock
 * first, then program groups, then the program enrolment, then the seat.
 */
export async function lockLicenses(tx: Tx, licenseIds: string[]) {
  for (const id of [...new Set(licenseIds)].sort()) {
    await tx.$queryRaw`SELECT "id" FROM "licenses" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }
}

async function lockProgramGroup(tx: Tx, programGroupId: string) {
  const [group] = await tx.$queryRaw<
    Array<{ organizationId: string; programId: string; capacity: number | null }>
  >`
    SELECT "organization_id" AS "organizationId", "program_id" AS "programId", "capacity"
    FROM "program_groups" WHERE "id" = ${programGroupId}::uuid FOR UPDATE`;
  if (!group) throw new Error("Program cohort not found.");
  return group;
}

/** Refuses when these people do not fit beside the others. The caller holds the group's lock. */
async function requireGroupCapacity(
  tx: Tx,
  programGroupId: string,
  capacity: number | null,
  userIds: string[],
) {
  if (capacity == null) return;
  const others = await tx.programEnrollment.count({
    where: {
      programGroupId,
      userId: { notIn: userIds },
      status: { not: "DROPPED" },
      OR: [{ licenseSeatId: null }, { licenseSeat: { status: { not: "REVOKED" } } }],
    },
  });
  if (others + new Set(userIds).size > capacity) throw new ProgramGroupFullError(others, capacity);
}

/**
 * Enrols seated learners into a program group, then fans each out to its courses and projects. The
 * group's row lock covers the count and the inserts, so two bulk enrolments cannot both take the
 * last places. A learner whose seat was revoked no longer counts, which frees the place.
 *
 * One seat pays for one enrolment in the programme: a seat already enrolled in another group is
 * refused, and `moveSeatToProgramGroup` moves it. A learner who is in this group already, under
 * another licence, is paid for from now on by the licence that ends last, so renewing gives access.
 */
export async function enrollSeatsInProgramGroup(input: {
  programGroupId: string;
  seats: Array<{ id: string; userId: string }>;
}): Promise<FanoutResult & { enrolled: number }> {
  const enrollmentIds = await db.$transaction(async (tx) => {
    const seatIds = input.seats.map((s) => s.id);
    const licenceIds = await tx.licenseSeat.findMany({
      where: { id: { in: seatIds } },
      select: { licenseId: true },
    });
    // The licence's lock is what stops two groups from enrolling the same seat at once.
    await lockLicenses(
      tx,
      licenceIds.map((s) => s.licenseId),
    );
    const group = await lockProgramGroup(tx, input.programGroupId);

    const elsewhere = await tx.programEnrollment.findMany({
      where: {
        licenseSeatId: { in: seatIds },
        programGroupId: { not: input.programGroupId },
        programGroup: { programId: group.programId },
        status: { not: "DROPPED" },
      },
      select: { licenseSeatId: true },
    });
    if (elsewhere.length > 0) {
      throw new SeatEnrolledElsewhereError(elsewhere.flatMap((e) => e.licenseSeatId ?? []));
    }

    const userIds = input.seats.map((s) => s.userId);
    await requireGroupCapacity(tx, input.programGroupId, group.capacity, userIds);

    // Longest licence first: it is the one that pays when a learner brings two seats.
    const seats = await tx.licenseSeat.findMany({
      where: { id: { in: seatIds }, userId: { not: null } },
      orderBy: [{ license: { endsAt: "desc" } }, { id: "asc" }],
      select: { id: true, userId: true, license: { select: { endsAt: true } } },
    });
    await tx.programEnrollment.createMany({
      data: seats.map((seat) => ({
        organizationId: group.organizationId,
        programGroupId: input.programGroupId,
        userId: seat.userId!,
        licenseSeatId: seat.id,
        status: "ENROLLED" as const,
      })),
      skipDuplicates: true,
    });
    const rows = await tx.programEnrollment.findMany({
      where: { programGroupId: input.programGroupId, userId: { in: userIds } },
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

  const comingSoon = new Map<string, LeftOutItem>();
  const runsUsedUp = new Map<string, LeftOutItem>();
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
 * Moves a seated learner to another group of the same programme. The enrolment itself moves, so the
 * project runs, course access and progress that hang from it stay as they are.
 */
export async function moveSeatToProgramGroup(input: {
  organizationId: string;
  seatId: string;
  programGroupId: string;
  /** Written in the same transaction, with where the learner was. */
  audit: (tx: Tx, move: { programEnrollmentId: string; fromGroupId: string }) => Promise<void>;
}): Promise<FanoutResult> {
  const { organizationId, seatId, programGroupId } = input;
  const programEnrollmentId = await db.$transaction(async (tx) => {
    const seat = await tx.licenseSeat.findFirst({
      where: { id: seatId, organizationId, status: "ACTIVATED", license: { status: "ACTIVE" } },
      select: { licenseId: true },
    });
    if (!seat) throw new GroupMoveError("Pick a student with an active seat.");
    await lockLicenses(tx, [seat.licenseId]);
    const target = await tx.programGroup.findFirst({
      where: { id: programGroupId, organizationId },
      select: { programId: true },
    });
    if (!target) throw new GroupMoveError("Cohort not found.");
    const enrollment = await tx.programEnrollment.findFirst({
      where: {
        licenseSeatId: seatId,
        organizationId,
        programGroup: { programId: target.programId },
        status: { in: ["ENROLLED", "IN_PROGRESS"] },
      },
      select: { id: true, userId: true, programGroupId: true },
    });
    if (!enrollment) {
      throw new GroupMoveError("This student has no unfinished enrolment in this program to move.");
    }
    if (enrollment.programGroupId === programGroupId) {
      throw new GroupMoveError("This student is already in that cohort.");
    }
    // Only the group that gains a person is counted, so only it is locked.
    const { capacity } = await lockProgramGroup(tx, programGroupId);
    await requireGroupCapacity(tx, programGroupId, capacity, [enrollment.userId]);
    const taken = await tx.programEnrollment.count({
      where: { programGroupId, userId: enrollment.userId },
    });
    if (taken > 0) throw new GroupMoveError("This student already has a place in that cohort.");
    const moved = await tx.programEnrollment.updateMany({
      where: {
        id: enrollment.id,
        programGroupId: enrollment.programGroupId,
        status: { in: ["ENROLLED", "IN_PROGRESS"] },
      },
      data: { programGroupId },
    });
    if (moved.count !== 1) {
      throw new GroupMoveError("The enrolment changed meanwhile. Reload and retry.");
    }
    await input.audit(tx, {
      programEnrollmentId: enrollment.id,
      fromGroupId: enrollment.programGroupId,
    });
    return enrollment.id;
  }, FANOUT_TX_OPTIONS);
  return syncProgramFanout(programEnrollmentId);
}

/**
 * Whether a programme licence still pays for a mentored run of this project for this learner. Whoever
 * then gives one holds the licence's lock.
 *
 * A licence of N seats pays for at most N mentored runs of each project in the programme, however
 * often seats are revoked, given back or passed on. A withdrawn run counts once a mentor was on it when
 * it started, because from then on it costs mentor fees, or once a mentor review was completed, because
 * the kickoff can get a new time later; one withdrawn earlier cost nothing and gives its place back. For the same reason a learner whose run was used does not start a second one
 * by losing the seat and getting it again.
 */
export async function mentoredRunAvailable(
  tx: Pick<Tx, "$queryRaw">,
  input: { licenseId: string; projectId: string; userId: string },
): Promise<boolean> {
  const { licenseId, projectId, userId } = input;
  const [row] = await tx.$queryRaw<Array<{ seats: number; used: number; usedByLearner: number }>>`
    SELECT l."seats",
           count(i."id")::int AS "used",
           (count(i."id") FILTER (WHERE i."user_id" = ${userId}::uuid))::int AS "usedByLearner"
    FROM "licenses" l
    LEFT JOIN "project_runs" i
      ON i."license_id" = l."id" AND i."project_id" = ${projectId}::uuid
     AND (i."status" <> 'WITHDRAWN' OR EXISTS (
           SELECT 1 FROM "mentor_assignments" a
            WHERE a."project_run_id" = i."id"
              AND coalesce(i."student_missed_kickoff_at", i."mentor_kickoff_at") IS NOT NULL
              AND (a."unassigned_at" IS NULL OR
                   a."unassigned_at" >= coalesce(i."student_missed_kickoff_at", i."mentor_kickoff_at")))
          OR EXISTS (
           SELECT 1 FROM "project_reviews" r
            WHERE r."project_run_id" = i."id"
              AND r."kind" <> 'AI_FIRST_PASS' AND r."status" = 'COMPLETED'))
    WHERE l."id" = ${licenseId}::uuid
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
      programGroup: {
        include: {
          program: {
            include: {
              items: {
                orderBy: { position: "asc" },
                include: {
                  course: { select: contractItemSelect },
                  project: {
                    select: {
                      ...contractItemSelect,
                      tier: true,
                      defenseRequired: true,
                      status: true,
                      publishedVersionId: true,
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
  const expiresAt = seat?.license.endsAt ?? pe.programGroup.endsAt ?? null;
  const paidFor = !seat || (seat.status === "ACTIVATED" && seat.license.status === "ACTIVE");
  if (!paidFor || pe.status === "DROPPED" || (expiresAt && expiresAt <= now)) {
    return { created: 0, comingSoon: [], runsUsedUp: [] };
  }
  // Names the licence paying for it, so ending the seat or the licence finds exactly these.
  const licenseId = seat?.licenseId ?? null;
  if (licenseId !== lockedLicenseId) {
    throw new Error("the licence paying for this enrolment changed meanwhile; run it again");
  }
  const runAvailable = async (projectId: string) =>
    !licenseId || mentoredRunAvailable(tx, { licenseId, projectId, userId: pe.userId });

  let created = 0;
  const comingSoon: LeftOutItem[] = [];
  const runsUsedUp: LeftOutItem[] = [];
  for (const item of pe.programGroup.program.items) {
    // Only for a programme from before the rule. Access that was given stays; nothing new is opened.
    const target = item.course ?? item.project;
    if (target && !canBeInContract(target, pe.organizationId)) {
      comingSoon.push({ id: (item.courseId ?? item.projectId)!, title: target.title });
      continue;
    }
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
        grant: { source: "PROGRAM", programEnrollmentId: pe.id, licenseId },
        expiresAt,
      });
      if (open === 0) created += 1;
    }

    if (item.itemType === "PROJECT" && item.projectId && item.project) {
      // A personal purchase of the same project stays separate — program capstones are reviewed
      // within the program. A withdrawn run is not picked up again: a new one starts.
      const existing = await tx.projectRun.findFirst({
        where: {
          programEnrollmentId: pe.id,
          projectId: item.projectId,
          status: { not: "WITHDRAWN" },
        },
        select: { id: true, status: true, licenseId: true },
      });
      if (existing) {
        // The licence that pays now takes over an unfinished run, so the old one's end does not
        // withdraw it. With no run left to give, the run stays with the licence that started it.
        if (
          existing.licenseId !== licenseId &&
          isUnfinishedRun(existing.status) &&
          (await runAvailable(item.projectId))
        ) {
          await tx.projectRun.updateMany({
            where: { id: existing.id, status: { in: UNFINISHED_RUN_STATUSES } },
            data: { licenseId },
          });
        }
      } else if (
        isProjectComingSoon(item.project) ||
        item.project.status !== "PUBLISHED" ||
        !item.project.publishedVersionId
      ) {
        // Staff have not approved a version yet, or it was taken off the catalogue.
        comingSoon.push({ id: item.projectId, title: item.project.title });
      } else if (!(await runAvailable(item.projectId))) {
        runsUsedUp.push({ id: item.projectId, title: item.project.title });
      } else {
        await tx.projectRun.create({
          data: {
            sellerOrganizationId: item.project.organizationId,
            projectId: item.projectId,
            userId: pe.userId,
            source: "PROGRAM",
            programEnrollmentId: pe.id,
            licenseId,
            requestedMentorLevel: null,
            projectVersionId: item.project.publishedVersionId,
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
