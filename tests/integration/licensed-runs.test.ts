import { describe, expect, it } from "vitest";

import { decideAppeal, requestAppeal } from "@/actions/appeals";
import { grantReviewRound } from "@/actions/mentor";
import { cancelLicense, confirmLicenseValue } from "@/actions/license";
import { finalizeProjectRun, submitStep } from "@/actions/project-work";
import { addProgramItem, bulkEnrollSeats, moveSeatToGroup } from "@/actions/program";
import { revokeSeat } from "@/actions/roster";
import { resolveCourseAccess } from "@/lib/commerce/entitlements";
import { db } from "@/lib/db";
import { runDailyMaintenance } from "@/lib/maintenance";

import {
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  platformShop,
  scoreAll,
  workShown,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** What a licence pays for ends with the seat or the licence; what is finished stays. */

const DAY = 86_400_000;

/** A learner seated on a programme licence, enrolled into a course and a project through it. */
async function seatedLearner() {
  const seller = await platformShop();
  const { course } = await createCourse(seller.id);
  const template = await createProjectRun({
    organizationId: seller.id,
    learnerId: (await createUser()).id,
  });
  const { tenant, owner } = await createTenant({ type: "COMPANY" });
  const program = await db.program.create({
    data: {
      organizationId: tenant.id,
      title: "Programme",
      slug: "programme",
      items: {
        create: [
          { position: 0, productType: "COURSE", productId: course.id },
          { position: 1, productType: "PROJECT", productId: template.project.id },
        ],
      },
    },
  });
  const cohort = await db.programGroup.create({
    data: { organizationId: tenant.id, programId: program.id, name: "C1", status: "OPEN" },
  });
  const license = await db.license.create({
    data: {
      organizationId: tenant.id,
      kind: "PROGRAM",
      programId: program.id,
      seats: 5,
      startsAt: new Date(Date.now() - DAY),
      endsAt: new Date(Date.now() + 30 * DAY),
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });
  const learner = await createUser();
  await db.membership.create({
    data: { organizationId: tenant.id, userId: learner.id, role: "ORG_STUDENT" },
  });
  const seat = await db.licenseSeat.create({
    data: {
      organizationId: tenant.id,
      licenseId: license.id,
      userId: learner.id,
      status: "ACTIVATED",
      activatedAt: new Date(),
    },
  });
  const enrolSeats = (seatIds: string[]) =>
    bulkEnrollSeats({ tenantSlug: tenant.slug, programGroupId: cohort.id, seatIds });
  actAs(owner);
  expect((await enrolSeats([seat.id]))?.data?.enrolled).toBe(1);
  const run = await db.projectRun.findFirstOrThrow({ where: { userId: learner.id } });
  const canOpen = async () => (await resolveCourseAccess(learner.id, course.id)).access;
  return {
    ...template,
    tenant,
    owner,
    cohort,
    license,
    learner,
    seat,
    run,
    course,
    enrolSeats,
    canOpen,
  };
}

const statusOf = async (id: string) =>
  (await db.projectRun.findUniqueOrThrow({ where: { id } })).status;

/** Puts the run in a mentor's hands, with a review waiting and a call booked. */
async function underReview(ctx: Awaited<ReturnType<typeof seatedLearner>>) {
  await db.projectRun.update({
    where: { id: ctx.run.id },
    data: { status: "IN_REVIEW", startedAt: new Date() },
  });
  const assignment = await db.mentorAssignment.create({
    data: {
      projectRunId: ctx.run.id,
      mentorProfileId: ctx.profile.id,
      checkpointFeeMinor: 1n,
      finalFeeMinor: 1n,
    },
  });
  const review = await db.projectReview.create({
    data: { projectRunId: ctx.run.id, kind: "MENTOR_CHECKPOINT", reviewerId: ctx.mentor.id },
  });
  const call = await db.liveSession.create({
    data: {
      organizationId: ctx.run.sellerOrganizationId,
      purpose: "MENTOR_CHECKPOINT",
      projectRunId: ctx.run.id,
      title: "Call",
      scheduledStartAt: new Date(Date.now() + DAY),
      scheduledEndAt: new Date(Date.now() + DAY + 3_600_000),
      joinUrl: "https://meet.example.test/x",
      hostId: ctx.mentor.id,
    },
  });
  return { assignment, review, call };
}

describe("a licence seat or licence ends", () => {
  it("the fan-out names the licence on both the course grant and the run", async () => {
    const ctx = await seatedLearner();
    expect(ctx.run).toMatchObject({ source: "PROGRAM", licenseId: ctx.license.id });
    expect(await db.enrollmentGrant.findFirstOrThrow()).toMatchObject({
      source: "PROGRAM",
      licenseId: ctx.license.id,
      expiresAt: ctx.license.endsAt,
    });
    expect(await ctx.canOpen()).toBe(true);
  });

  it("revoking the seat closes the course and withdraws the run with everything on it", async () => {
    const ctx = await seatedLearner();
    const { assignment, review, call } = await underReview(ctx);
    actAs(ctx.owner);
    expect(
      (await revokeSeat({ tenantSlug: ctx.tenant.slug, seatId: ctx.seat.id }))?.serverError,
    ).toBeUndefined();

    expect(await ctx.canOpen()).toBe(false);
    expect(await statusOf(ctx.run.id)).toBe("WITHDRAWN");
    expect(
      (await db.mentorAssignment.findUniqueOrThrow({ where: { id: assignment.id } })).unassignedAt,
    ).not.toBeNull();
    expect((await db.projectReview.findUniqueOrThrow({ where: { id: review.id } })).status).toBe(
      "CANCELLED",
    );
    expect((await db.liveSession.findUniqueOrThrow({ where: { id: call.id } })).status).toBe(
      "CANCELLED",
    );

    // Neither side can bring it back.
    actAs(ctx.learner);
    const submitted = await submitStep({
      projectRunId: ctx.run.id,
      projectStepId: ctx.projectStep.id,
      notes: "Late",
    });
    expect(submitted?.serverError).toContain("isn't accepting submissions");
    actAs(ctx.mentor);
    const verdict = await finalizeProjectRun({
      projectRunId: ctx.run.id,
      decision: "PASS",
      summary: "Solid work across every milestone.",
      scores: await scoreAll(ctx.run.id, 90),
      stepSubmissionIds: await workShown(ctx.run.id),
    });
    expect(verdict?.serverError).toBeTruthy();
    expect(await statusOf(ctx.run.id)).toBe("WITHDRAWN");
  });

  it("a finished run and its credential stay", async () => {
    const ctx = await seatedLearner();
    await db.projectRun.update({
      where: { id: ctx.run.id },
      data: { status: "PASSED", completedAt: new Date(), finalScoreBps: 8000 },
    });
    await db.credential.create({
      data: {
        userId: ctx.learner.id,
        kind: "PROJECT",
        projectRunId: ctx.run.id,
        verificationCode: "AAAA-BBBB-CCCC",
        holderName: ctx.learner.name,
        title: ctx.project.title,
        issuerName: "Org",
      },
    });
    actAs(ctx.owner);
    await cancelLicense({ tenantSlug: ctx.tenant.slug, licenseId: ctx.license.id });
    expect(await ctx.canOpen()).toBe(false);
    expect(await statusOf(ctx.run.id)).toBe("PASSED");
    expect(await db.credential.count({ where: { revokedAt: null } })).toBe(1);
  });

  it("the daily job does the same for a licence past its end", async () => {
    const ctx = await seatedLearner();
    await db.license.update({
      where: { id: ctx.license.id },
      data: { endsAt: new Date(Date.now() - 1000) },
    });
    const { results, failedSteps } = await runDailyMaintenance();
    expect(failedSteps).toEqual([]);
    expect(results).toMatchObject({
      licensesExpired: 1,
      licensedGrantsRevoked: 1,
      licensedRunsWithdrawn: 1,
    });
    expect(await statusOf(ctx.run.id)).toBe("WITHDRAWN");
    expect(await ctx.canOpen()).toBe(false);
  });

  it("a seat given back and enrolled again opens the course and starts a new run", async () => {
    const ctx = await seatedLearner();
    actAs(ctx.owner);
    await revokeSeat({ tenantSlug: ctx.tenant.slug, seatId: ctx.seat.id });
    await db.licenseSeat.update({
      where: { id: ctx.seat.id },
      data: { status: "ACTIVATED", revokedAt: null },
    });
    expect((await ctx.enrolSeats([ctx.seat.id]))?.data?.enrolled).toBe(1);
    expect(await ctx.canOpen()).toBe(true);
    const runs = await db.projectRun.findMany({ where: { userId: ctx.learner.id } });
    expect(runs.map((r) => r.status).sort()).toEqual(["PENDING_KICKOFF", "WITHDRAWN"]);
  });

  it("two bulk enrolments cannot take one last place", async () => {
    const ctx = await seatedLearner();
    await db.programGroup.update({ where: { id: ctx.cohort.id }, data: { capacity: 2 } });
    const seats = [];
    for (let i = 0; i < 2; i++) {
      const user = await createUser();
      seats.push(
        await db.licenseSeat.create({
          data: {
            organizationId: ctx.tenant.id,
            licenseId: ctx.license.id,
            userId: user.id,
            status: "ACTIVATED",
            activatedAt: new Date(),
          },
        }),
      );
    }
    actAs(ctx.owner);
    const results = await Promise.all(seats.map((s) => ctx.enrolSeats([s.id])));
    expect(results.filter((r) => r?.serverError?.startsWith("Capacity exceeded"))).toHaveLength(1);
    expect(await db.programEnrollment.count()).toBe(2);
  });
});

type Seated = Awaited<ReturnType<typeof seatedLearner>>;

const newSeat = async (ctx: Seated, licenseId = ctx.license.id, userId?: string) =>
  db.licenseSeat.create({
    data: {
      organizationId: ctx.tenant.id,
      licenseId,
      userId: userId ?? (await createUser()).id,
      status: "ACTIVATED",
      activatedAt: new Date(),
    },
  });
const newCohort = (ctx: Seated, data: { capacity?: number } = {}) =>
  db.programGroup.create({
    data: {
      organizationId: ctx.tenant.id,
      programId: ctx.cohort.programId,
      name: "C2",
      status: "OPEN",
      ...data,
    },
  });
const enrolIn = (ctx: Seated, programGroupId: string, seatIds: string[]) => {
  actAs(ctx.owner);
  return bulkEnrollSeats({ tenantSlug: ctx.tenant.slug, programGroupId, seatIds });
};
/** Revokes the seat, then gives it back to the same person. */
async function loseAndRegain(ctx: Seated) {
  actAs(ctx.owner);
  const revoked = await revokeSeat({ tenantSlug: ctx.tenant.slug, seatId: ctx.seat.id });
  expect(revoked?.serverError).toBeUndefined();
  await db.licenseSeat.update({
    where: { id: ctx.seat.id },
    data: { status: "ACTIVATED", revokedAt: null },
  });
}
/** A mentor is on the run, and its kickoff time is `days` from now. */
async function kickedOff(ctx: Seated, run: { id: string }, days: number) {
  await db.projectRun.update({
    where: { id: run.id },
    data: {
      status: "IN_PROGRESS",
      startedAt: new Date(Date.now() - 5 * DAY),
      mentorKickoffAt: new Date(Date.now() + days * DAY),
    },
  });
  await db.mentorAssignment.create({
    data: {
      projectRunId: run.id,
      mentorProfileId: ctx.profile.id,
      checkpointFeeMinor: 1n,
      finalFeeMinor: 1n,
    },
  });
}

describe("one seat pays for one enrolment and one mentored run", () => {
  it("a seat cannot be enrolled in a second cohort, also when both are tried at once", async () => {
    const ctx = await seatedLearner();
    const other = await newCohort(ctx);
    const refused = await enrolIn(ctx, other.id, [ctx.seat.id]);
    expect(refused?.serverError).toContain("already in another cohort");
    expect(await db.programEnrollment.count()).toBe(1);
    expect(await db.projectRun.count({ where: { userId: ctx.learner.id } })).toBe(1);

    const seat = await newSeat(ctx);
    actAs(ctx.owner);
    const results = await Promise.all(
      [ctx.cohort.id, other.id].map((id) => enrolIn(ctx, id, [seat.id])),
    );
    expect(results.filter((r) => r?.serverError)).toHaveLength(1);
    expect(await db.programEnrollment.count({ where: { licenseSeatId: seat.id } })).toBe(1);
  });

  it("moving to another cohort keeps the run, and respects its capacity", async () => {
    const ctx = await seatedLearner();
    const full = await newCohort(ctx, { capacity: 1 });
    const other = await newSeat(ctx);
    expect((await enrolIn(ctx, full.id, [other.id]))?.data?.enrolled).toBe(1);
    const move = () => {
      actAs(ctx.owner);
      return moveSeatToGroup({
        tenantSlug: ctx.tenant.slug,
        programGroupId: full.id,
        seatId: ctx.seat.id,
      });
    };
    expect((await move())?.serverError).toContain("Capacity exceeded");

    await db.programGroup.update({ where: { id: full.id }, data: { capacity: 2 } });
    expect((await move())?.serverError).toBeUndefined();
    const enrollment = await db.programEnrollment.findFirstOrThrow({
      where: { userId: ctx.learner.id },
    });
    expect(enrollment.programGroupId).toBe(full.id);
    expect(await db.projectRun.findMany({ where: { userId: ctx.learner.id } })).toEqual([
      expect.objectContaining({ id: ctx.run.id, programEnrollmentId: enrollment.id }),
    ]);
    expect(await ctx.canOpen()).toBe(true);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: "program.cohort.learner_moved" },
      include: { changes: true },
    });
    expect(audit.changes).toContainEqual(
      expect.objectContaining({ before: ctx.cohort.id, after: full.id }),
    );
  });

  it("a learner whose run was kicked off does not get a second one by regaining the seat", async () => {
    const ctx = await seatedLearner();
    await kickedOff(ctx, ctx.run, -1);
    await loseAndRegain(ctx);
    const again = await ctx.enrolSeats([ctx.seat.id]);
    expect(again?.data).toMatchObject({ enrolled: 1, runsUsedUp: [ctx.project.title] });
    expect(await db.projectRun.count({ where: { userId: ctx.learner.id } })).toBe(1);
    // Everything else the seat pays for is back.
    expect(await ctx.canOpen()).toBe(true);
  });

  it("a run withdrawn before its kickoff cost nothing, so its place is given back", async () => {
    const ctx = await seatedLearner();
    await kickedOff(ctx, ctx.run, 2);
    await loseAndRegain(ctx);
    // The planned time passing afterwards does not turn it into a used run.
    await db.projectRun.update({
      where: { id: ctx.run.id },
      data: { mentorKickoffAt: new Date() },
    });
    expect((await ctx.enrolSeats([ctx.seat.id]))?.data?.runsUsedUp).toEqual([]);
    expect(await db.projectRun.count({ where: { userId: ctx.learner.id } })).toBe(2);
  });

  it("a run stays used when its kickoff got a later time after it had started", async () => {
    for (const how of ["free call", "review given"] as const) {
      const ctx = await seatedLearner();
      await kickedOff(ctx, ctx.run, 2);
      if (how === "free call") {
        await db.projectRun.update({
          where: { id: ctx.run.id },
          data: { studentMissedKickoffAt: new Date(Date.now() - DAY) },
        });
      } else {
        const assignment = await db.mentorAssignment.findFirstOrThrow({
          where: { projectRunId: ctx.run.id },
        });
        await db.projectReview.create({
          data: {
            projectRunId: ctx.run.id,
            reviewerId: ctx.mentor.id,
            mentorAssignmentId: assignment.id,
            kind: "MENTOR_CHECKPOINT",
            status: "COMPLETED",
            decision: "APPROVED",
            completedAt: new Date(),
          },
        });
      }
      await loseAndRegain(ctx);
      const again = await ctx.enrolSeats([ctx.seat.id]);
      expect(again?.data).toMatchObject({ runsUsedUp: [ctx.project.title] });
      expect(await db.projectRun.count({ where: { userId: ctx.learner.id } })).toBe(1);
    }
  });

  it("passing seats on never starts more mentored runs than the licence has seats", async () => {
    const ctx = await seatedLearner();
    await db.license.update({ where: { id: ctx.license.id }, data: { seats: 1 } });
    await kickedOff(ctx, ctx.run, -1);
    actAs(ctx.owner);
    await revokeSeat({ tenantSlug: ctx.tenant.slug, seatId: ctx.seat.id });
    const replacement = await newSeat(ctx);
    const enrolled = await enrolIn(ctx, ctx.cohort.id, [replacement.id]);
    expect(enrolled?.data).toMatchObject({ enrolled: 1, runsUsedUp: [ctx.project.title] });
    expect(await db.projectRun.count({ where: { licenseId: ctx.license.id } })).toBe(1);

    // Two learners at once cannot both take the one run that is left.
    await db.license.update({ where: { id: ctx.license.id }, data: { seats: 2 } });
    const [a, b] = [await newSeat(ctx), await newSeat(ctx)];
    await Promise.all([a, b].map((s) => enrolIn(ctx, ctx.cohort.id, [s.id])));
    expect(await db.projectRun.count({ where: { licenseId: ctx.license.id } })).toBe(2);
  });
});

describe("a renewed licence", () => {
  const renew = (ctx: Seated) =>
    db.license.create({
      data: {
        organizationId: ctx.tenant.id,
        kind: "PROGRAM",
        programId: ctx.cohort.programId,
        seats: 5,
        startsAt: new Date(Date.now() - DAY),
        endsAt: new Date(Date.now() + 365 * DAY),
        status: "ACTIVE",
        activatedAt: new Date(),
      },
    });

  it("gives access to a learner whose old licence ended, in the same cohort", async () => {
    const ctx = await seatedLearner();
    actAs(ctx.owner);
    await cancelLicense({ tenantSlug: ctx.tenant.slug, licenseId: ctx.license.id });
    expect(await ctx.canOpen()).toBe(false);

    const licence = await renew(ctx);
    const seat = await newSeat(ctx, licence.id, ctx.learner.id);
    expect((await enrolIn(ctx, ctx.cohort.id, [seat.id]))?.data?.enrolled).toBe(1);
    expect(await ctx.canOpen()).toBe(true);
    expect(await db.programEnrollment.findMany()).toEqual([
      expect.objectContaining({ licenseSeatId: seat.id }),
    ]);
  });

  it("takes over access and the unfinished run, so the old one's end takes nothing away", async () => {
    const ctx = await seatedLearner();
    const licence = await renew(ctx);
    const seat = await newSeat(ctx, licence.id, ctx.learner.id);
    await enrolIn(ctx, ctx.cohort.id, [seat.id]);
    // The older, shorter licence does not take it back.
    await enrolIn(ctx, ctx.cohort.id, [ctx.seat.id]);
    expect(await db.programEnrollment.findFirstOrThrow()).toMatchObject({ licenseSeatId: seat.id });

    actAs(ctx.owner);
    await cancelLicense({ tenantSlug: ctx.tenant.slug, licenseId: ctx.license.id });
    expect(await ctx.canOpen()).toBe(true);
    expect(await db.projectRun.findMany({ where: { userId: ctx.learner.id } })).toEqual([
      expect.objectContaining({
        id: ctx.run.id,
        status: "PENDING_KICKOFF",
        licenseId: licence.id,
      }),
    ]);
  });
});

describe("a failed run opened again after the student moved to another licence", () => {
  const licence = (ctx: Seated, seats: number) =>
    db.license.create({
      data: {
        organizationId: ctx.tenant.id,
        kind: "PROGRAM",
        programId: ctx.cohort.programId,
        seats,
        startsAt: new Date(Date.now() - DAY),
        endsAt: new Date(Date.now() + 365 * DAY),
        status: "ACTIVE",
        activatedAt: new Date(),
      },
    });
  /** The run did not pass, and then its licence ended. */
  async function failedAndEnded() {
    const ctx = await seatedLearner();
    await kickedOff(ctx, ctx.run, -4);
    await db.projectRun.update({
      where: { id: ctx.run.id },
      data: { status: "FAILED", completedAt: new Date(), finalScoreBps: 3000 },
    });
    actAs(ctx.owner);
    const ended = await cancelLicense({ tenantSlug: ctx.tenant.slug, licenseId: ctx.license.id });
    expect(ended?.serverError).toBeUndefined();
    return { ...ctx, admin: await createUser({ role: "admin" }) };
  }
  const reopen = (ctx: Awaited<ReturnType<typeof failedAndEnded>>) => {
    actAs(ctx.admin);
    return grantReviewRound({ projectRunId: ctx.run.id, extraReviews: 0, reopen: true });
  };
  const runOf = (ctx: Seated) => db.projectRun.findUniqueOrThrow({ where: { id: ctx.run.id } });

  it("moves to the licence that pays for the seat now, and ends with that one", async () => {
    const ctx = await failedAndEnded();
    expect((await reopen(ctx))?.serverError).toContain("refunded or has ended");

    const renewed = await licence(ctx, 5);
    const seat = await newSeat(ctx, renewed.id, ctx.learner.id);
    expect((await enrolIn(ctx, ctx.cohort.id, [seat.id]))?.data?.enrolled).toBe(1);
    // Enrolling again keeps the result and starts nothing.
    expect(await runOf(ctx)).toMatchObject({ status: "FAILED", licenseId: ctx.license.id });
    expect(await db.projectRun.count({ where: { userId: ctx.learner.id } })).toBe(1);

    expect((await reopen(ctx))?.serverError).toBeUndefined();
    expect(await runOf(ctx)).toMatchObject({
      status: "CHANGES_REQUESTED",
      extraReviews: 1,
      licenseId: renewed.id,
    });
    actAs(ctx.owner);
    await cancelLicense({ tenantSlug: ctx.tenant.slug, licenseId: renewed.id });
    expect(await statusOf(ctx.run.id)).toBe("WITHDRAWN");
  });

  /** The mentor's FAIL that an appeal is about. */
  const verdictOf = async (ctx: Seated) => {
    const assignment = await db.mentorAssignment.findFirstOrThrow({
      where: { projectRunId: ctx.run.id },
    });
    const work = await db.stepSubmission.create({
      data: {
        projectRunId: ctx.run.id,
        projectVersionId: ctx.run.projectVersionId,
        projectStepId: ctx.projectStep.id,
        status: "SUBMITTED",
      },
    });
    const { id } = await db.projectReview.create({
      data: {
        projectRunId: ctx.run.id,
        kind: "MENTOR_FINAL",
        reviewerId: ctx.mentor.id,
        mentorAssignmentId: assignment.id,
        reviewedWork: { create: { stepSubmissionId: work.id } },
      },
    });
    return db.projectReview.update({
      where: { id },
      data: {
        status: "COMPLETED",
        decision: "FAIL",
        overallScoreBps: 3000,
        completedAt: new Date(),
      },
    });
  };
  const appeal = (ctx: Seated) => {
    actAs(ctx.learner);
    return requestAppeal({
      projectRunId: ctx.run.id,
      reason: "The tests I handed in were not counted.",
    });
  };
  const accept = async (ctx: Awaited<ReturnType<typeof failedAndEnded>>) => {
    const { id } = await db.verdictAppeal.findFirstOrThrow();
    const other = await db.mentorProfile.create({
      data: { userId: (await createUser()).id, headline: "Other", status: "ACTIVE" },
    });
    actAs(ctx.admin);
    return decideAppeal({ decision: "ACCEPTED", appealId: id, mentorProfileId: other.id });
  };

  it("can be appealed once the new licence pays, and an accepted appeal moves it there", async () => {
    const ctx = await failedAndEnded();
    await verdictOf(ctx);
    expect((await appeal(ctx))?.serverError).toContain("refunded or has ended");

    const renewed = await licence(ctx, 5);
    const seat = await newSeat(ctx, renewed.id, ctx.learner.id);
    await enrolIn(ctx, ctx.cohort.id, [seat.id]);
    expect((await appeal(ctx))?.serverError).toBeUndefined();
    // Asking moves nothing, and the usual rule holds: once.
    expect(await runOf(ctx)).toMatchObject({ status: "FAILED", licenseId: ctx.license.id });
    expect((await appeal(ctx))?.serverError).toContain("already appealed");

    expect((await accept(ctx))?.serverError).toBeUndefined();
    expect(await runOf(ctx)).toMatchObject({
      status: "IN_PROGRESS",
      extraReviews: 1,
      licenseId: renewed.id,
    });
  });

  it("an appeal is not accepted when the new licence has ended since", async () => {
    const ctx = await failedAndEnded();
    await verdictOf(ctx);
    const renewed = await licence(ctx, 5);
    const seat = await newSeat(ctx, renewed.id, ctx.learner.id);
    await enrolIn(ctx, ctx.cohort.id, [seat.id]);
    expect((await appeal(ctx))?.serverError).toBeUndefined();
    await db.license.update({
      where: { id: renewed.id },
      data: { endsAt: new Date(Date.now() - 1000) },
    });

    expect((await accept(ctx))?.serverError).toContain("refunded or has ended");
    expect(await runOf(ctx)).toMatchObject({ status: "FAILED", licenseId: ctx.license.id });
    expect((await db.verdictAppeal.findFirstOrThrow()).status).toBe("OPEN");
  });

  it("stays closed when the new licence has no mentored run of the project left", async () => {
    const ctx = await failedAndEnded();
    const renewed = await licence(ctx, 1);
    const first = await newSeat(ctx, renewed.id);
    await enrolIn(ctx, ctx.cohort.id, [first.id]);
    await kickedOff(ctx, await db.projectRun.findFirstOrThrow({ where: { userId: first.userId! } }), -1);
    actAs(ctx.owner);
    await revokeSeat({ tenantSlug: ctx.tenant.slug, seatId: first.id });
    const seat = await newSeat(ctx, renewed.id, ctx.learner.id);
    expect((await enrolIn(ctx, ctx.cohort.id, [seat.id]))?.data?.enrolled).toBe(1);

    expect((await reopen(ctx))?.serverError).toContain("refunded or has ended");
    await verdictOf(ctx);
    expect((await appeal(ctx))?.serverError).toContain("refunded or has ended");
    expect(await runOf(ctx)).toMatchObject({ status: "FAILED", licenseId: ctx.license.id });
  });
});

describe("the items of a programme", () => {
  it("are frozen from the moment staff confirm what its draft licence is worth", async () => {
    const ctx = await seatedLearner();
    await db.license.update({ where: { id: ctx.license.id }, data: { status: "DRAFT" } });
    const { course } = await createCourse(ctx.course.organizationId);
    const add = () => {
      actAs(ctx.owner);
      return addProgramItem({
        tenantSlug: ctx.tenant.slug,
        programId: ctx.cohort.programId,
        itemType: "COURSE",
        courseId: course.id,
        required: false,
      });
    };
    expect((await add())?.serverError).toBeUndefined();
    actAs(await createUser({ role: "admin" }));
    const confirmed = await confirmLicenseValue({ licenseId: ctx.license.id, valueRupees: 1000 });
    expect(confirmed?.serverError).toBeUndefined();
    expect((await add())?.serverError).toContain("licensed");
  });
});
