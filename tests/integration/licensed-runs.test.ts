import { describe, expect, it } from "vitest";

import { cancelLicense } from "@/actions/license";
import { finalizeProjectInstance, submitMilestone } from "@/actions/project-work";
import { bulkEnrollSeats } from "@/actions/program";
import { revokeSeat } from "@/actions/roster";
import { resolveCourseAccess } from "@/lib/commerce/entitlements";
import { db } from "@/lib/db";
import { runDailyMaintenance } from "@/lib/maintenance";

import { createCourse, createProjectRun, createTenant, createUser } from "./support/fixtures";
import { actAs } from "./support/session";

/** What a licence pays for ends with the seat or the licence; what is finished stays. */

const DAY = 86_400_000;

/** A learner seated on a programme licence, enrolled into a course and a project through it. */
async function seatedLearner() {
  const { tenant: seller } = await createTenant();
  const { course } = await createCourse(seller.id);
  const template = await createProjectRun({
    organizationId: seller.id,
    learnerId: (await createUser()).id,
  });
  const { tenant, owner } = await createTenant({ type: "ENTERPRISE" });
  const program = await db.program.create({
    data: {
      organizationId: tenant.id,
      title: "Programme",
      slug: "programme",
      items: {
        create: [
          { position: 0, itemType: "COURSE", courseId: course.id },
          { position: 1, itemType: "PROJECT", projectId: template.project.id },
        ],
      },
    },
  });
  const cohort = await db.programCohort.create({
    data: { organizationId: tenant.id, programId: program.id, name: "C1", status: "OPEN" },
  });
  const license = await db.orgLicense.create({
    data: {
      organizationId: tenant.id,
      kind: "PROGRAM",
      programId: program.id,
      seats: 5,
      startsAt: new Date(Date.now() - DAY),
      endsAt: new Date(Date.now() + 30 * DAY),
      status: "ACTIVE",
    },
  });
  const learner = await createUser();
  await db.membership.create({
    data: { organizationId: tenant.id, userId: learner.id, role: "MEMBER" },
  });
  const seat = await db.licenseSeat.create({
    data: {
      organizationId: tenant.id,
      licenseId: license.id,
      userId: learner.id,
      status: "ACTIVATED",
    },
  });
  const enrolSeats = (seatIds: string[]) =>
    bulkEnrollSeats({ tenantSlug: tenant.slug, programCohortId: cohort.id, seatIds });
  actAs(owner);
  expect((await enrolSeats([seat.id]))?.data?.enrolled).toBe(1);
  const run = await db.projectInstance.findFirstOrThrow({ where: { userId: learner.id } });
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
  (await db.projectInstance.findUniqueOrThrow({ where: { id } })).status;

/** Puts the run in a mentor's hands, with a review waiting and a call booked. */
async function underReview(ctx: Awaited<ReturnType<typeof seatedLearner>>) {
  await db.projectInstance.update({
    where: { id: ctx.run.id },
    data: { status: "IN_REVIEW", startedAt: new Date() },
  });
  const assignment = await db.mentorAssignment.create({
    data: {
      projectInstanceId: ctx.run.id,
      mentorProfileId: ctx.profile.id,
      checkpointFeeMinor: 1n,
      finalFeeMinor: 1n,
    },
  });
  const review = await db.projectReview.create({
    data: { projectInstanceId: ctx.run.id, kind: "MENTOR_CHECKPOINT", reviewerId: ctx.mentor.id },
  });
  const call = await db.liveSession.create({
    data: {
      organizationId: ctx.run.organizationId,
      purpose: "MENTOR_CHECKPOINT",
      projectInstanceId: ctx.run.id,
      title: "Call",
      scheduledStartAt: new Date(Date.now() + DAY),
      scheduledEndAt: new Date(Date.now() + DAY + 3_600_000),
      joinUrl: "https://meet.example.test/x",
      hostUserId: ctx.mentor.id,
    },
  });
  return { assignment, review, call };
}

describe("a licence seat or licence ends", () => {
  it("the fan-out names the licence on both the course grant and the run", async () => {
    const ctx = await seatedLearner();
    expect(ctx.run).toMatchObject({ source: "PROGRAM", orgLicenseId: ctx.license.id });
    expect(await db.enrollmentGrant.findFirstOrThrow()).toMatchObject({
      source: "PROGRAM",
      orgLicenseId: ctx.license.id,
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
    const submitted = await submitMilestone({
      projectInstanceId: ctx.run.id,
      milestoneId: ctx.milestone.id,
      notes: "Late",
    });
    expect(submitted?.serverError).toContain("isn't accepting submissions");
    actAs(ctx.mentor);
    const verdict = await finalizeProjectInstance({
      projectInstanceId: ctx.run.id,
      decision: "PASS",
      summary: "Solid work across every milestone.",
      finalScore: 90,
    });
    expect(verdict?.serverError).toBeTruthy();
    expect(await statusOf(ctx.run.id)).toBe("WITHDRAWN");
  });

  it("a finished run and its credential stay", async () => {
    const ctx = await seatedLearner();
    await db.projectInstance.update({
      where: { id: ctx.run.id },
      data: { status: "PASSED", completedAt: new Date() },
    });
    await db.credential.create({
      data: {
        userId: ctx.learner.id,
        kind: "PROJECT",
        projectInstanceId: ctx.run.id,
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
    await db.orgLicense.update({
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
    const runs = await db.projectInstance.findMany({ where: { userId: ctx.learner.id } });
    expect(runs.map((r) => r.status).sort()).toEqual(["PENDING_KICKOFF", "WITHDRAWN"]);
  });

  it("two bulk enrolments cannot take one last place", async () => {
    const ctx = await seatedLearner();
    await db.programCohort.update({ where: { id: ctx.cohort.id }, data: { capacity: 2 } });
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
