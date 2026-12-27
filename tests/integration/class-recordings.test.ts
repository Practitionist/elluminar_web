import { beforeEach, describe, expect, it, vi } from "vitest";

/** Recordings of classes: who is asked, who can watch, and when a recording disappears. */

vi.mock("@/lib/video", async () => {
  const { fakeVideoHost } = await import("./support/fake-video-host");
  return { getVideoHost: () => fakeVideoHost, isVideoUploadAvailable: () => true };
});

import {
  answerClassRecording,
  confirmClassRecording,
  refreshClassRecording,
  removeClassRecording,
  setClassRecorded,
  startClassRecording,
  withdrawRecordingConsent,
} from "@/actions/recordings";
import { db } from "@/lib/db";
import { newestNo, peopleWhoDidNotAgree } from "@/lib/learning/class-recording";
import { listStudentClasses, resolveJoin } from "@/lib/learning/live-access";
import { runDailyMaintenance } from "@/lib/maintenance";
import { syncVideo } from "@/lib/video/assets";

import { fakeVideoHost as host } from "./support/fake-video-host";
import { createCourse, createProjectRun, createTenant, createUser, enrol, type TestUser } from "./support/fixtures";
import { actAs } from "./support/session";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const LINK = "https://meet.google.com/abc-defg-hij";
const FILE = { sizeBytes: 1000, durationSec: 300 };

const turn = (enabled: boolean) =>
  db.featureFlag.upsert({
    where: { key: "class-recordings" },
    update: { enabled },
    create: { key: "class-recordings", enabled },
  });

beforeEach(async () => {
  host.reset();
  await turn(true);
});

/** A class of a cohort with two students. It starts in `startsIn` minutes and lasts an hour. */
async function liveClass(startsIn: number, isRecorded = true) {
  const { tenant, owner } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const cohort = await db.cohort.create({
    data: { organizationId: tenant.id, courseId: course.id, name: "C", slug: "c", startsAt: new Date() },
  });
  const [asha, ravi] = [await createUser(), await createUser()];
  for (const student of [asha, ravi]) await enrol(student, course.id, { cohortId: cohort.id });
  const at = (minutes: number) => new Date(Date.now() + minutes * MIN);
  const { id } = await db.liveSession.create({
    data: {
      organizationId: tenant.id,
      purpose: "COHORT_CLASS",
      courseId: course.id,
      cohortId: cohort.id,
      title: "Week 1",
      scheduledStartAt: at(startsIn),
      scheduledEndAt: at(startsIn + 60),
      joinUrl: LINK,
      hostId: owner.id,
      isRecorded,
    },
  });
  return { tenant, owner, course, cohort, asha, ravi, id, ref: { tenantSlug: tenant.slug, liveSessionId: id } };
}
type Class = Awaited<ReturnType<typeof liveClass>>;

const move = (id: string, minutes: number) =>
  db.liveSession.update({
    where: { id },
    data: {
      scheduledStartAt: new Date(Date.now() + minutes * MIN),
      scheduledEndAt: new Date(Date.now() + (minutes + 60) * MIN),
    },
  });

async function answer(c: Class, student: TestUser, agree: boolean) {
  actAs(student);
  expect((await answerClassRecording({ liveSessionId: c.id, agree }))?.serverError).toBeUndefined();
}

/** A finished class in which Asha agreed and Ravi did not, with its recording. */
async function recordedClass() {
  const c = await liveClass(-5);
  await answer(c, c.asha, true);
  await answer(c, c.ravi, false);
  await move(c.id, -120);
  await upload(c);
  return c;
}

/** The newest "no" that a page opened now would show. */
const seenNow = async (c: Class) =>
  newestNo(await db.consentRecord.findMany({ where: { liveSessionId: c.id, decision: { not: "GRANTED" } } }));

async function upload(c: Class) {
  actAs(c.owner);
  const started = await startClassRecording({ ...c.ref, file: FILE, checked: true, seenNo: await seenNow(c) });
  expect(started?.serverError).toBeUndefined();
  host.finish(started!.data!.uploadUrl);
  expect(await syncVideo(started!.data!.videoId)).toBe("READY");
}

async function watch(who: TestUser | null, c: Class) {
  actAs(who);
  return (await refreshClassRecording({ liveSessionId: c.id }))?.data?.kind ?? "refused";
}

describe("joining a class that is recorded", () => {
  it("asks once, and either answer lets the student in", async () => {
    const c = await liveClass(-5);
    for (const [student, agree] of [
      [c.asha, true],
      [c.ravi, false],
    ] as const) {
      expect(await resolveJoin(c.id, student.id)).toEqual({ kind: "ask-recording", title: "Week 1" });
      await answer(c, student, agree);
      expect(await resolveJoin(c.id, student.id)).toEqual({ kind: "go", url: LINK });
    }
    expect(await resolveJoin(c.id, c.owner.id)).toEqual({ kind: "go", url: LINK });
    expect(await peopleWhoDidNotAgree(c.id)).toEqual([{ name: c.ravi.name, answer: "no" }]);
  });

  it("asks nothing when the class is not recorded or the feature is off", async () => {
    const plain = await liveClass(-5, false);
    expect(await resolveJoin(plain.id, plain.asha.id)).toMatchObject({ kind: "go" });
    const c = await liveClass(-5);
    await turn(false);
    expect(await resolveJoin(c.id, c.asha.id)).toMatchObject({ kind: "go" });
  });

  it("takes no answer from someone outside the cohort", async () => {
    const c = await liveClass(-5);
    const selfPaced = await createUser();
    await enrol(selfPaced, c.course.id);
    actAs(selfPaced);
    expect((await answerClassRecording({ liveSessionId: c.id, agree: true }))?.serverError).toBeTruthy();
    expect(await db.consentRecord.count()).toBe(0);
  });
});

describe("saying that a class is recorded", () => {
  it("works until students can join, and tells them", async () => {
    const c = await liveClass(60, false);
    actAs(c.owner);
    expect((await setClassRecorded({ ...c.ref, recorded: true }))?.serverError).toBeUndefined();
    expect(await db.notification.count({ where: { title: { contains: "will be recorded" } } })).toBe(2);
    await move(c.id, 10);
    expect((await setClassRecorded({ ...c.ref, recorded: false }))?.serverError).toContain("15 minutes");
    expect((await db.liveSession.findUniqueOrThrow({ where: { id: c.id } })).isRecorded).toBe(true);
  });

  it("is refused while the feature is off, and for a class of another studio", async () => {
    const c = await liveClass(60, false);
    const { tenant, owner } = await createTenant();
    actAs(owner);
    const foreign = { tenantSlug: tenant.slug, liveSessionId: c.id, recorded: true };
    expect((await setClassRecorded(foreign))?.serverError).toBeTruthy();
    await turn(false);
    actAs(c.owner);
    expect((await setClassRecorded({ ...c.ref, recorded: true }))?.serverError).toContain("can't be recorded");
    expect((await db.liveSession.findUniqueOrThrow({ where: { id: c.id } })).isRecorded).toBe(false);
  });
});

describe("a recording", () => {
  it("is seen by the cohort and the studio, and by nobody else in the course", async () => {
    const c = await recordedClass();
    const selfPaced = await createUser();
    await enrol(selfPaced, c.course.id);
    const { owner: rival } = await createTenant();

    expect(await watch(c.asha, c)).toBe("hosted");
    // Also by someone who did not agree to be in it.
    expect(await watch(c.ravi, c)).toBe("hosted");
    expect(await watch(c.owner, c)).toBe("hosted");
    for (const other of [selfPaced, rival, await createUser(), null]) {
      expect(await watch(other, c)).toBe("refused");
    }
    expect(await listStudentClasses(c.asha.id, { past: true })).toMatchObject([
      { recordingHref: `/learn/classes/${c.id}/recording` },
    ]);
    await turn(false);
    expect(await watch(c.asha, c)).toBe("refused");
    expect(await listStudentClasses(c.asha.id, { past: true })).toMatchObject([{ recordingHref: null }]);
  });

  it("is refused before the end, unannounced, or without the check", async () => {
    const running = await liveClass(-5);
    actAs(running.owner);
    const start = (c: Class) => startClassRecording({ ...c.ref, file: FILE, checked: true, seenNo: null });
    expect((await start(running))?.serverError).toContain("after the class");
    const unannounced = await liveClass(-120, false);
    actAs(unannounced.owner);
    expect((await start(unannounced))?.serverError).toContain("told before");
    const c = await liveClass(-120);
    actAs(c.owner);
    const unchecked = await startClassRecording({ ...c.ref, file: FILE, checked: false as true, seenNo: null });
    expect(unchecked?.validationErrors).toBeTruthy();
    expect(await db.videoAsset.count()).toBe(0);
  });

  it("is hidden the moment somebody takes back their yes, until the studio has checked again", async () => {
    const c = await recordedClass();
    actAs(c.asha);
    expect((await withdrawRecordingConsent({ liveSessionId: c.id }))?.data).toEqual({ withdrawn: true });
    expect(await watch(c.ravi, c)).toBe("refused");
    expect(await watch(c.owner, c)).toBe("hosted");
    expect(await db.notification.count({ where: { userId: c.owner.id } })).toBe(1);
    expect((await peopleWhoDidNotAgree(c.id)).map((p) => p.name).sort()).toEqual(
      [c.asha.name, c.ravi.name].sort(),
    );
    actAs(c.owner);
    expect((await confirmClassRecording({ ...c.ref, checked: true, seenNo: await seenNow(c) }))?.serverError).toBeUndefined();
    expect(await watch(c.ravi, c)).toBe("hosted");
  });

  it("stays hidden when somebody says no after the page of the check was opened", async () => {
    const c = await recordedClass();
    actAs(c.asha);
    await withdrawRecordingConsent({ liveSessionId: c.id });
    const seenNo = await seenNow(c);
    // Ravi agrees now and takes it back, while the studio looks at a page that does not say so.
    await db.consentRecord.create({
      data: {
        userId: c.ravi.id,
        purpose: "SESSION_RECORDING",
        noticeVersionId: (await db.noticeVersion.findFirstOrThrow({ where: { purpose: "SESSION_RECORDING" } })).id,
        decision: "GRANTED",
        liveSessionId: c.id,
      },
    });
    actAs(c.ravi);
    expect((await withdrawRecordingConsent({ liveSessionId: c.id }))?.data).toEqual({ withdrawn: true });

    actAs(c.owner);
    const present = (await db.liveSession.findUniqueOrThrow({ where: { id: c.id } })).recordingVideoAssetId;
    const again = await confirmClassRecording({ ...c.ref, checked: true, seenNo });
    expect(again?.serverError).toMatch(/after you opened this page/);
    const cut = await startClassRecording({ ...c.ref, file: FILE, checked: true, seenNo });
    expect(cut?.serverError).toMatch(/after you opened this page/);
    expect(await watch(c.asha, c)).toBe("refused");
    expect((await db.liveSession.findUniqueOrThrow({ where: { id: c.id } })).recordingVideoAssetId).toBe(present);
    expect(await db.videoAsset.count({ where: { targetLiveSessionId: c.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { action: "live_session.recording_checked_again" } })).toBe(0);

    actAs(c.owner);
    expect((await confirmClassRecording({ ...c.ref, checked: true, seenNo: await seenNow(c) }))?.serverError).toBeUndefined();
    expect(await watch(c.asha, c)).toBe("hosted");
  });

  it("does not come back while its cut version is on the way", async () => {
    const c = await recordedClass();
    actAs(c.asha);
    await withdrawRecordingConsent({ liveSessionId: c.id });
    actAs(c.owner);
    await startClassRecording({ ...c.ref, file: FILE, checked: true, seenNo: await seenNow(c) });
    expect(await watch(c.ravi, c)).toBe("refused");
    expect(host.videos.has("video1")).toBe(false);
  });

  it("is deleted by the studio, or by itself 90 days after the end of the cohort", async () => {
    const removed = await recordedClass();
    actAs(removed.owner);
    await removeClassRecording(removed.ref);
    expect(host.videos.size).toBe(0);

    const c = await recordedClass();
    await db.liveSession.update({
      where: { id: c.id },
      data: {
        scheduledStartAt: new Date(Date.now() - 100 * DAY),
        scheduledEndAt: new Date(Date.now() - 99 * DAY),
      },
    });
    await db.cohort.update({
      where: { id: c.cohort.id },
      data: { startsAt: new Date(Date.now() - 120 * DAY), endsAt: new Date(Date.now() - 89 * DAY) },
    });
    expect((await runDailyMaintenance()).results).toMatchObject({ recordingsDeleted: 0 });
    expect(await watch(c.asha, c)).toBe("hosted");
    await db.cohort.update({
      where: { id: c.cohort.id },
      data: { endsAt: new Date(Date.now() - 91 * DAY) },
    });
    expect(await watch(c.asha, c)).toBe("refused");
    expect((await runDailyMaintenance()).results).toMatchObject({ recordingsDeleted: 1 });
    expect(host.videos.size).toBe(0);
    expect(await db.videoAsset.count()).toBe(0);
  });
});

it("the database refuses a recorded mentor call", async () => {
  const { tenant, owner } = await createTenant();
  const learner = await createUser();
  await createProjectRun({ organizationId: tenant.id, learnerId: learner.id, run: { status: "IN_PROGRESS" } });
  const run = await db.projectRun.findFirstOrThrow();
  const call = (isRecorded: boolean) =>
    db.liveSession.create({
      data: {
        organizationId: tenant.id,
        purpose: "MENTOR_CHECKPOINT",
        projectRunId: run.id,
        title: "Call",
        scheduledStartAt: new Date(),
        scheduledEndAt: new Date(Date.now() + 60 * MIN),
        joinUrl: LINK,
        hostId: owner.id,
        isRecorded,
      },
    });
  await expect(call(true)).rejects.toThrow();
  await expect(call(false)).resolves.toMatchObject({ isRecorded: false });
});
