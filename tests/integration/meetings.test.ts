import { describe, expect, it } from "vitest";

import { cancelLiveSession, rescheduleLiveSession, scheduleLiveSession } from "@/actions/live";
import { cancelKickoff, rescheduleKickoff } from "@/actions/mentor";
import { db } from "@/lib/db";
import { findCalendarEvent } from "@/lib/learning/calendar-access";

import { boughtProject, createCourse, createTenant, createUser, enrol } from "./support/fixtures";
import { actAs } from "./support/session";

/** Moving and calling off classes and kickoffs, and who may put them in a calendar. */

const DAY = 86_400_000;
const daysAhead = (days: number) => new Date(Date.now() + days * DAY);

async function classWithLearner() {
  const { tenant, owner } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const cohort = await db.cohort.create({
    data: {
      organizationId: tenant.id,
      courseId: course.id,
      name: "C",
      slug: "c",
      startsAt: new Date(),
    },
  });
  const learner = await createUser();
  await enrol(learner, course.id, { cohortId: cohort.id });
  actAs(owner);
  const scheduled = await scheduleLiveSession({
    tenantSlug: tenant.slug,
    cohortId: cohort.id,
    title: "Class",
    scheduledStartAt: daysAhead(2),
    joinUrl: "https://meet.google.com/abc-defg-hij",
  });
  return { tenant, owner, learner, id: scheduled!.data!.liveSessionId };
}

const session = (id: string) => db.liveSession.findUniqueOrThrow({ where: { id } });
const notices = (userId: string) => db.notification.count({ where: { userId } });

describe("a live class", () => {
  it("is moved keeping its length, then cancelled, and the learner is told each time", async () => {
    const ctx = await classWithLearner();
    const to = daysAhead(5);
    const at = { tenantSlug: ctx.tenant.slug, liveSessionId: ctx.id };
    expect(
      (await rescheduleLiveSession({ ...at, scheduledStartAt: to }))?.serverError,
    ).toBeUndefined();
    const moved = await session(ctx.id);
    expect(moved.scheduledStartAt).toEqual(to);
    expect(moved.scheduledEndAt).toEqual(new Date(to.getTime() + 90 * 60_000));

    expect((await cancelLiveSession(at))?.serverError).toBeUndefined();
    expect((await session(ctx.id)).status).toBe("CANCELLED");
    expect(await notices(ctx.learner.id)).toBe(3);
    expect((await cancelLiveSession(at))?.serverError).toContain("scheduled");
    expect(await notices(ctx.learner.id)).toBe(3);
  });

  it("cannot be changed after it ended, or by another studio", async () => {
    const ctx = await classWithLearner();
    const other = await createTenant();
    actAs(other.owner);
    const foreign = await cancelLiveSession({
      tenantSlug: other.tenant.slug,
      liveSessionId: ctx.id,
    });
    expect(foreign?.serverError).toContain("scheduled");

    await db.liveSession.update({
      where: { id: ctx.id },
      data: {
        scheduledStartAt: new Date(Date.now() - 2 * DAY),
        scheduledEndAt: new Date(Date.now() - DAY),
      },
    });
    actAs(ctx.owner);
    const late = await rescheduleLiveSession({
      tenantSlug: ctx.tenant.slug,
      liveSessionId: ctx.id,
      scheduledStartAt: daysAhead(3),
    });
    expect(late?.serverError).toContain("hasn't ended");
  });

  it("goes into the calendar of its learners and the studio's team only", async () => {
    const ctx = await classWithLearner();
    const stranger = await createUser();
    // Our join address, never the meeting link itself.
    expect(await findCalendarEvent("class", ctx.id, ctx.learner.id)).toMatchObject({
      url: expect.stringContaining(`/join/${ctx.id}`),
    });
    expect(await findCalendarEvent("class", ctx.id, ctx.owner.id)).not.toBeNull();
    expect(await findCalendarEvent("class", ctx.id, stranger.id)).toBeNull();
    expect(
      await findCalendarEvent("class", ctx.id, stranger.id, { isPlatformAdmin: true }),
    ).not.toBeNull();
    await db.enrollmentGrant.updateMany({ data: { revokedAt: new Date(), revokeReason: "STAFF_REVOKED" } });
    expect(await findCalendarEvent("class", ctx.id, ctx.learner.id)).toBeNull();
  });
});

describe("a kickoff", () => {
  const start = async () => {
    const ctx = await boughtProject({
      run: { status: "IN_PROGRESS", startedAt: new Date(), mentorKickoffAt: daysAhead(3) },
    });
    actAs(ctx.admin);
    return ctx;
  };
  const reload = (id: string) => db.projectRun.findUniqueOrThrow({ where: { id } });

  it("only moves later, also after it was cancelled", async () => {
    const ctx = await start();
    const projectRunId = ctx.projectRun.id;
    const move = (days: number) =>
      rescheduleKickoff({ projectRunId, kickoffAt: daysAhead(days) });
    expect((await move(1))?.serverError).toContain("only move later");

    const first = (await reload(projectRunId)).mentorKickoffAt!;
    const cancel = (kickoffAt: Date) => cancelKickoff({ projectRunId, kickoffAt });
    expect((await cancel(first))?.serverError).toBeUndefined();
    expect((await reload(projectRunId)).mentorKickoffAt).toBeNull();
    expect((await move(2))?.serverError).toContain("only move later");
    expect((await move(6))?.serverError).toBeUndefined();
    // The first request, sent again, does not cancel the new time.
    expect((await cancel(first))?.serverError).toContain("another time now");
    expect((await reload(projectRunId)).mentorKickoffAt).not.toBeNull();
    expect(await notices(ctx.learner.id)).toBe(2);

    expect(await findCalendarEvent("kickoff", projectRunId, ctx.learner.id)).not.toBeNull();
    expect(await findCalendarEvent("kickoff", projectRunId, (await createUser()).id)).toBeNull();
  });

  it("cannot be changed once its time has come", async () => {
    const ctx = await start();
    const projectRunId = ctx.projectRun.id;
    const passed = new Date(Date.now() - DAY);
    await db.projectRun.update({
      where: { id: projectRunId },
      data: { mentorKickoffAt: passed },
    });
    expect((await cancelKickoff({ projectRunId, kickoffAt: passed }))?.serverError).toContain("has passed");
    const moved = await rescheduleKickoff({ projectRunId, kickoffAt: daysAhead(6) });
    expect(moved?.serverError).toContain("has passed");
  });
});
