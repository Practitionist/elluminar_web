import { describe, expect, it } from "vitest";

import { setLiveSessionLink } from "@/actions/live";
import JoinClassPage from "@/app/join/[id]/page";
import { db } from "@/lib/db";
import { listStudentClasses, resolveJoin } from "@/lib/learning/live-access";

import { createCourse, createTenant, createUser, enrol } from "./support/fixtures";
import { actAs } from "./support/session";

/** Who gets the meeting link of a class, and when. */

const LINK = "https://meet.google.com/abc-defg-hij";
const MIN = 60_000;
const fromNow = (minutes: number) => new Date(Date.now() + minutes * MIN);

/** A class that starts in `startsIn` minutes and lasts an hour. */
async function liveClass(startsIn: number, data: { joinUrl?: string | null; provider?: "FERMION" } = {}) {
  const { tenant, owner } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const cohort = await db.cohort.create({
    data: { organizationId: tenant.id, courseId: course.id, name: "C", slug: "c", startsAt: new Date() },
  });
  const student = await createUser();
  await enrol(student, course.id, { cohortId: cohort.id });
  const { id } = await db.liveSession.create({
    data: {
      organizationId: tenant.id,
      purpose: "COHORT_CLASS",
      courseId: course.id,
      cohortId: cohort.id,
      title: "Class",
      scheduledStartAt: fromNow(startsIn),
      scheduledEndAt: fromNow(startsIn + 60),
      joinUrl: LINK,
      hostUserId: owner.id,
      ...data,
    },
  });
  return { tenant, owner, student, course, id };
}

describe("joining a class", () => {
  it("sends a student to the meeting while it is open, late joiners included", async () => {
    for (const startsIn of [10, -50]) {
      const ctx = await liveClass(startsIn);
      expect(await resolveJoin(ctx.id, ctx.student.id)).toEqual({ kind: "go", url: LINK });
    }
    const ctx = await liveClass(-5);
    actAs(ctx.student);
    await expect(JoinClassPage({ params: Promise.resolve({ id: ctx.id }) })).rejects.toThrow(
      `REDIRECT:${LINK}`,
    );
  });

  it("gives no link before it opens, after the end or when cancelled", async () => {
    const early = await liveClass(20);
    expect(await resolveJoin(early.id, early.student.id)).toMatchObject({ kind: "early" });
    const over = await liveClass(-61);
    expect(await resolveJoin(over.id, over.student.id)).toMatchObject({ kind: "ended" });
    const off = await liveClass(0);
    await db.liveSession.update({ where: { id: off.id }, data: { status: "CANCELLED" } });
    expect(await resolveJoin(off.id, off.student.id)).toMatchObject({ kind: "cancelled" });
    expect(await resolveJoin(off.id, off.owner.id)).toMatchObject({ kind: "cancelled" });
  });

  it("tells a stranger, another studio and a student whose access ended nothing", async () => {
    const ctx = await liveClass(0);
    const other = await createTenant();
    const none = { kind: "not-found" };
    expect(await resolveJoin(ctx.id, (await createUser()).id)).toEqual(none);
    expect(await resolveJoin(ctx.id, other.owner.id)).toEqual(none);
    await db.enrollmentGrant.updateMany({
      data: { revokedAt: new Date(), revokeReason: "STAFF_REVOKED" },
    });
    expect(await resolveJoin(ctx.id, ctx.student.id)).toEqual(none);
    expect(await listStudentClasses(ctx.student.id)).toEqual([]);
  });

  it("lets the studio's instructor in at any time before or after", async () => {
    for (const startsIn of [600, -600]) {
      const ctx = await liveClass(startsIn);
      const instructor = await createUser();
      await db.membership.create({
        data: { organizationId: ctx.tenant.id, userId: instructor.id, role: "INSTRUCTOR" },
      });
      expect(await resolveJoin(ctx.id, instructor.id)).toEqual({ kind: "go", url: LINK });
    }
  });

  it("never follows a stored link that fails the meeting-link check", async () => {
    const ctx = await liveClass(0, { joinUrl: "https://evil.example.test/meet" });
    expect(await resolveJoin(ctx.id, ctx.student.id)).toMatchObject({
      kind: "no-link",
      studioSlug: null,
    });
  });

  it("lists running and past classes without their links", async () => {
    const ctx = await liveClass(-30);
    const running = await listStudentClasses(ctx.student.id, { courseId: ctx.course.id });
    expect(running).toMatchObject([{ id: ctx.id, hasLink: true }]);
    expect(JSON.stringify(running)).not.toContain(LINK);
    const later = { past: true, now: fromNow(120) };
    expect(await listStudentClasses(ctx.student.id, later)).toMatchObject([
      { id: ctx.id, recordingHref: null },
    ]);
  });
});

describe("a class without a link", () => {
  it("is given one by its own studio only", async () => {
    const ctx = await liveClass(0, { joinUrl: null, provider: "FERMION" });
    expect(await resolveJoin(ctx.id, ctx.owner.id)).toMatchObject({
      kind: "no-link",
      studioSlug: ctx.tenant.slug,
    });

    const other = await createTenant();
    actAs(other.owner);
    const foreign = await setLiveSessionLink({
      tenantSlug: other.tenant.slug,
      liveSessionId: ctx.id,
      joinUrl: LINK,
    });
    expect(foreign?.serverError).toContain("scheduled");

    actAs(ctx.owner);
    const saved = await setLiveSessionLink({
      tenantSlug: ctx.tenant.slug,
      liveSessionId: ctx.id,
      joinUrl: LINK,
    });
    expect(saved?.serverError).toBeUndefined();
    expect(await resolveJoin(ctx.id, ctx.student.id)).toEqual({ kind: "go", url: LINK });
  });
});
