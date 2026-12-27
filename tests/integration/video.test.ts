import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Uploaded video through its real actions, webhook and jobs. Only the host is a stand-in. */

vi.mock("@/lib/video", async () => {
  const { fakeVideoHost } = await import("./support/fake-video-host");
  return { getVideoHost: () => fakeVideoHost, isVideoUploadAvailable: () => true };
});

import { deleteEntity, reviewCourse, submitCourseForReview, upsertLesson } from "@/actions/course";
import { takeOffline } from "@/actions/moderation";
import {
  cancelLessonVideoUpload,
  checkLessonVideo,
  generateLessonCaptions,
  listLessonCaptions,
  refreshLessonVideo,
  removeLessonCaptions,
  removeLessonVideo,
  startLessonVideo,
  uploadLessonCaptions,
} from "@/actions/video";
import CourseForStaffPage from "@/app/(admin)/admin/moderation/courses/[courseId]/page";
import { POST } from "@/app/api/webhooks/video/route";
import { db } from "@/lib/db";
import { runDailyMaintenance } from "@/lib/maintenance";
import { studioVideoSeconds, syncVideo } from "@/lib/video/assets";
import { sweepVideos } from "@/lib/video/jobs";

import { renderPage, textOf } from "../support/render";
import { fakeVideoHost as host } from "./support/fake-video-host";
import { createCourse, createTenant, createUser, enrol } from "./support/fixtures";
import { actAs, runAs } from "./support/session";

const HOUR = 3_600_000;
const FILE = { sizeBytes: 1000, durationSec: 300 };

beforeEach(() => host.reset());

async function studio(opts: Parameters<typeof createCourse>[1] = {}) {
  const { tenant, owner } = await createTenant();
  const { course, section, lesson } = await createCourse(tenant.id, opts);
  await db.lesson.update({ where: { id: lesson.id }, data: { type: "VIDEO" } });
  actAs(owner);
  return { tenant, owner, course, section, lesson, ref: { tenantSlug: tenant.slug, lessonId: lesson.id } };
}
type Studio = Awaited<ReturnType<typeof studio>>;

async function start({ ref }: Studio, file: { sizeBytes: number; durationSec: number | null } = FILE) {
  const started = await startLessonVideo({ ...ref, file });
  expect(started?.serverError).toBeUndefined();
  return started!.data!;
}

/** A lesson with a finished video. */
async function withVideo(s: Studio) {
  const upload = await start(s);
  host.finish(upload.uploadUrl);
  expect(await syncVideo(upload.videoId)).toBe("READY");
  return upload.videoId;
}

const lessonOf = (s: Studio) => db.lesson.findUniqueOrThrow({ where: { id: s.lesson.id } });
const post = (event: { body: string; headers: Record<string, string> }) =>
  POST(new NextRequest("http://localhost/api/webhooks/video", { method: "POST", ...event }));
const age = (id: string, hours: number) => {
  const then = new Date(Date.now() - hours * HOUR);
  return db.$executeRaw`UPDATE "video_assets" SET "created_at" = ${then}, "updated_at" = ${then} WHERE "id" = ${id}::uuid`;
};

describe("an upload", () => {
  it("reaches the lesson only when the host says it is ready", async () => {
    const s = await studio();
    const upload = await start(s);
    expect((await lessonOf(s)).videoAssetId).toBeNull();
    expect((await checkLessonVideo(s.ref))?.data?.status).toBe("UPLOADING");

    host.arrive(upload.uploadUrl);
    expect((await checkLessonVideo(s.ref))?.data?.status).toBe("PROCESSING");
    expect((await lessonOf(s)).videoAssetId).toBeNull();

    host.finish(upload.uploadUrl, 299.4);
    expect((await checkLessonVideo(s.ref))?.data?.status).toBeNull();
    expect(await lessonOf(s)).toMatchObject({ videoAssetId: upload.videoId, durationSec: 300 });
    expect(await db.videoAsset.findUniqueOrThrow({ where: { id: upload.videoId } })).toMatchObject({
      status: "READY",
      durationSec: 300,
      targetLessonId: null,
    });
  });

  it("keeps the present video until the new one is ready, then deletes the old one", async () => {
    const s = await studio();
    const first = await withVideo(s);
    const second = await start(s);
    expect((await lessonOf(s)).videoAssetId).toBe(first);
    host.finish(second.uploadUrl);
    await syncVideo(second.videoId);
    expect((await lessonOf(s)).videoAssetId).toBe(second.videoId);
    expect((await db.videoAsset.findMany()).map((v) => v.id)).toEqual([second.videoId]);
    expect([...host.videos.keys()]).toEqual(["video2"]);
  });

  it("says why it failed, and leaves the lesson as it was", async () => {
    const s = await studio();
    const first = await withVideo(s);
    host.fail((await start(s)).uploadUrl);
    expect((await checkLessonVideo(s.ref))?.data).toEqual({ status: "FAILED", failure: "DAMAGED" });
    expect((await lessonOf(s)).videoAssetId).toBe(first);
  });

  it("is never shown while anyone could watch it without a signed address", async () => {
    const s = await studio();
    const upload = await start(s);
    const videoRef = host.finish(upload.uploadUrl);
    host.videos.set(videoRef, { ...host.videos.get(videoRef)!, isPrivate: false });
    await expect(syncVideo(upload.videoId)).rejects.toThrow("not private");
    expect((await lessonOf(s)).videoAssetId).toBeNull();
  });

  it("can be cancelled, and a second one for the lesson replaces an unfinished first", async () => {
    const s = await studio();
    await start(s);
    const second = await start(s);
    expect((await db.videoAsset.findMany()).map((v) => v.id)).toEqual([second.videoId]);
    expect((await cancelLessonVideoUpload(s.ref))?.serverError).toBeUndefined();
    expect(await db.videoAsset.count()).toBe(0);
    expect(host.videos.size).toBe(0);
  });

  it("leaves nothing behind when the host can't start it", async () => {
    const s = await studio();
    host.down = true;
    expect((await startLessonVideo({ ...s.ref, file: FILE }))?.serverError).toContain("couldn't be started");
    expect(await db.videoAsset.count()).toBe(0);
  });

  it("is refused for a lesson of another studio, and to someone who only studies", async () => {
    const mine = await studio();
    const theirs = await studio();
    actAs(mine.owner);
    const foreign = { tenantSlug: mine.tenant.slug, lessonId: theirs.lesson.id };
    expect((await startLessonVideo({ ...foreign, file: FILE }))?.serverError).toBe("Lesson not found.");
    expect((await removeLessonVideo(foreign))?.serverError).toBe("Lesson not found.");
    const student = await createUser();
    await enrol(student, mine.course.id);
    actAs(student);
    expect((await startLessonVideo({ ...mine.ref, file: FILE }))?.serverError).toBeTruthy();
    expect(await db.videoAsset.count()).toBe(0);
  });
});

describe("the limit of a studio", () => {
  it("counts finished videos by their length and others by the longest they can be", async () => {
    const s = await studio();
    await withVideo(s);
    expect(await studioVideoSeconds(s.tenant.id)).toBe(300);
    await start(s, { sizeBytes: 1000, durationSec: 600 });
    expect(await studioVideoSeconds(s.tenant.id)).toBe(300 + 660);
  });

  it("holds when two uploads start at the same moment", async () => {
    const s = await studio();
    const other = await db.lesson.create({
      data: {
        organizationId: s.tenant.id,
        courseId: s.course.id,
        sectionId: s.section.id,
        type: "VIDEO",
        title: "Second",
        position: 1,
      },
    });
    await db.platformSettings.update({ where: { id: 1 }, data: { videoStudioMinutes: 10 } });
    const both = await Promise.all(
      [s.lesson.id, other.id].map((lessonId) =>
        runAs(s.owner, () => startLessonVideo({ tenantSlug: s.tenant.slug, lessonId, file: FILE })),
      ),
    );
    expect(both.filter((r) => r?.data)).toHaveLength(1);
    expect(both.find((r) => r?.serverError)?.serverError).toContain("10 minutes of video");
  });
});

describe("the webhook of the host", () => {
  it("finishes the video once, whatever is repeated", async () => {
    const s = await studio();
    const upload = await start(s);
    const event = host.event(host.finish(upload.uploadUrl));
    expect((await post(event)).status).toBe(200);
    expect((await lessonOf(s)).videoAssetId).toBe(upload.videoId);
    await db.lesson.update({ where: { id: s.lesson.id }, data: { videoAssetId: null } });
    expect(await (await post(event)).json()).toEqual({ ok: true, deduped: true });
    expect((await lessonOf(s)).videoAssetId).toBeNull();
    expect(await db.webhookEvent.findMany()).toMatchObject([
      { provider: "CLOUDFLARE_STREAM", status: "PROCESSED", attempts: 1, mode: null },
    ]);
  });

  it("is not believed: the host is asked", async () => {
    const s = await studio();
    const videoRef = host.arrive((await start(s)).uploadUrl);
    await post(host.event(videoRef, { readyToStream: true, status: { state: "ready" } }));
    expect((await lessonOf(s)).videoAssetId).toBeNull();
  });

  it("is refused without the host's signature, and leaves nothing", async () => {
    const s = await studio();
    const event = host.event(host.finish((await start(s)).uploadUrl));
    expect((await post({ ...event, headers: { "x-test-signature": "forged" } })).status).toBe(401);
    expect(await db.webhookEvent.count()).toBe(0);
    expect((await lessonOf(s)).videoAssetId).toBeNull();
  });

  it("skips a video it does not know, and works the second time after a failure", async () => {
    const s = await studio();
    expect((await post(host.event("elsewhere"))).status).toBe(200);
    expect((await db.webhookEvent.findFirstOrThrow()).status).toBe("SKIPPED");
    const upload = await start(s);
    const event = host.event(host.finish(upload.uploadUrl));
    host.down = true;
    expect((await post(event)).status).toBe(500);
    host.down = false;
    expect((await post(event)).status).toBe(200);
    expect((await lessonOf(s)).videoAssetId).toBe(upload.videoId);
  });
});

describe("the repair jobs", () => {
  it("find a finished video that no webhook told about", async () => {
    const s = await studio();
    const upload = await start(s);
    host.finish(upload.uploadUrl);
    expect(await sweepVideos()).toMatchObject({ videosAsked: 0 });
    await age(upload.videoId, 1);
    expect(await sweepVideos()).toMatchObject({ videosAsked: 1, videosReady: 1 });
    expect((await lessonOf(s)).videoAssetId).toBe(upload.videoId);
  });

  it("give up an upload after a day, and keep finished ones and one that did arrive", async () => {
    const old = await studio();
    const finished = await withVideo(old);
    await age(finished, 24 * 90);
    const abandoned = await start(await studio());
    await age(abandoned.videoId, 25);
    const arrivedIn = await studio();
    const arrived = await start(arrivedIn);
    host.finish(arrived.uploadUrl);
    await age(arrived.videoId, 25);
    const recent = await start(await studio());

    const { results, failedSteps } = await runDailyMaintenance();

    expect(failedSteps).toEqual([]);
    expect(results).toMatchObject({ videosRemoved: 1 });
    expect((await db.videoAsset.findMany()).map((v) => v.id).sort()).toEqual(
      [finished, arrived.videoId, recent.videoId].sort(),
    );
    expect(host.videos.size).toBe(3);
    expect((await lessonOf(arrivedIn)).videoAssetId).toBe(arrived.videoId);
  });

  it("delete a video later when the host refused at first", async () => {
    const s = await studio();
    await withVideo(s);
    host.down = true;
    expect((await removeLessonVideo(s.ref))?.serverError).toBeUndefined();
    expect((await lessonOf(s)).videoAssetId).toBeNull();
    expect(await db.videoAsset.count()).toBe(1);
    host.down = false;
    expect((await runDailyMaintenance()).results).toMatchObject({ videosRemoved: 1 });
    expect(await db.videoAsset.count()).toBe(0);
    expect(host.videos.size).toBe(0);
  });

  it("warn staff once a week when a month nears its minutes", async () => {
    const admin = await createUser({ role: "ADMIN" });
    const told = () =>
      db.notification.count({ where: { userId: admin.id, dedupeKey: { startsWith: "video-minutes-" } } });
    host.minutes = 100;
    await runDailyMaintenance();
    expect(await told()).toBe(0);
    host.minutes = 19_000;
    await runDailyMaintenance();
    await runDailyMaintenance();
    expect(await told()).toBe(1);
  });
});

describe("who can watch", () => {
  const watch = async (who: Parameters<typeof actAs>[0], s: Studio) => {
    actAs(who);
    const result = await refreshLessonVideo({ lessonId: s.lesson.id });
    return result?.data?.kind ?? "refused";
  };

  it("a student with access, the studio's team and platform staff, and nobody else", async () => {
    const s = await studio();
    await withVideo(s);
    const student = await createUser();
    await enrol(student, s.course.id);
    const refunded = await createUser();
    await enrol(refunded, s.course.id, { grant: { revokedAt: new Date(), revokeReason: "REFUNDED" } });
    const { owner: rival } = await createTenant();

    expect(await watch(student, s)).toBe("hosted");
    expect(await watch(s.owner, s)).toBe("hosted");
    expect(await watch(await createUser({ role: "ADMIN" }), s)).toBe("hosted");
    expect(await watch(refunded, s)).toBe("refused");
    expect(await watch(rival, s)).toBe("refused");
    expect(await watch(await createUser(), s)).toBe("refused");
    expect(await watch(null, s)).toBe("refused");
  });

  it("anyone for a free preview, also without an account, but only of a course on sale", async () => {
    for (const [opts, expected] of [
      [{}, "hosted"],
      [{ status: "DRAFT" }, "refused"],
      [{ visibility: "PRIVATE" }, "refused"],
    ] as const) {
      const s = await studio(opts);
      await withVideo(s);
      await db.lesson.update({ where: { id: s.lesson.id }, data: { isFreePreview: true } });
      expect(await watch(await createUser(), s)).toBe(expected);
      expect(await watch(null, s)).toBe(expected);
    }
  });

  it("a student only once the lesson is unlocked, for a few hours at a time", async () => {
    const s = await studio();
    await withVideo(s);
    const student = await createUser();
    await enrol(student, s.course.id);
    actAs(student);
    const { data } = (await refreshLessonVideo({ lessonId: s.lesson.id }))!;
    if (data?.kind !== "hosted") throw new Error("expected a hosted video");
    const lasts = Date.parse(data.expiresAt) - Date.now();
    expect(lasts).toBeGreaterThan(HOUR);
    expect(lasts).toBeLessThan(2 * HOUR);
    await db.lesson.update({ where: { id: s.lesson.id }, data: { releaseAfterDays: 7 } });
    expect(await watch(student, s)).toBe("refused");
  });
});

describe("a video nobody uses", () => {
  it("is deleted with its lesson, also when the lesson is only archived", async () => {
    for (const used of [false, true]) {
      const s = await studio();
      await withVideo(s);
      await start(s);
      if (used) {
        const enrollment = await enrol(await createUser(), s.course.id);
        await db.lessonProgress.create({ data: { enrollmentId: enrollment.id, lessonId: s.lesson.id } });
      }
      const removed = await deleteEntity({
        tenantSlug: s.tenant.slug,
        courseId: s.course.id,
        kind: used ? "SECTION" : "LESSON",
        id: used ? s.section.id : s.lesson.id,
      });
      expect(removed?.serverError).toBeUndefined();
      expect(await db.lesson.count({ where: { id: s.lesson.id } })).toBe(used ? 1 : 0);
      expect(await db.videoAsset.count()).toBe(0);
      expect(host.videos.size).toBe(0);
    }
  });

  it("stays while another lesson has it", async () => {
    const s = await studio();
    const videoAssetId = await withVideo(s);
    await db.lesson.create({
      data: {
        organizationId: s.tenant.id,
        courseId: s.course.id,
        sectionId: s.section.id,
        type: "VIDEO",
        title: "Same video",
        position: 1,
        videoAssetId,
      },
    });
    await removeLessonVideo(s.ref);
    expect(await db.videoAsset.count()).toBe(1);
    expect(host.videos.size).toBe(1);
  });

  it("goes when a link is pasted instead; editing the title keeps the video and its length", async () => {
    const s = await studio();
    const videoId = await withVideo(s);
    const base = {
      tenantSlug: s.tenant.slug,
      courseId: s.course.id,
      sectionId: s.section.id,
      lessonId: s.lesson.id,
      type: "VIDEO" as const,
      title: "Renamed",
    };
    expect((await upsertLesson({ ...base, durationSec: 60 }))?.serverError).toBeUndefined();
    expect(await lessonOf(s)).toMatchObject({ title: "Renamed", videoAssetId: videoId, durationSec: 300 });

    await upsertLesson({ ...base, externalVideoUrl: "https://example.com/v.mp4" });
    expect(host.videos.size).toBe(0);
    expect(await db.videoAsset.findMany()).toMatchObject([
      { provider: "EXTERNAL", playbackUrl: "https://example.com/v.mp4" },
    ]);
  });
});

describe("captions", () => {
  it("are uploaded, made from speech and removed by the studio only", async () => {
    const s = await studio();
    expect((await listLessonCaptions(s.ref))?.serverError).toContain("Upload a video first");
    await withVideo(s);
    const vtt = "WEBVTT\n\n00:00.000 --> 00:01.000\nनमस्ते";
    const added = await uploadLessonCaptions({ ...s.ref, language: "hi", vtt });
    expect(added?.data?.captions).toMatchObject([{ language: "hi", state: "ready" }]);
    const made = await generateLessonCaptions(s.ref);
    expect(made?.data?.captions.find((c) => c.language === "en")).toMatchObject({
      generated: true,
      state: "in-progress",
    });
    expect((await generateLessonCaptions(s.ref))?.serverError).toContain("already");
    const left = await removeLessonCaptions({ ...s.ref, language: "en" });
    expect(left?.data?.captions.map((c) => c.language)).toEqual(["hi"]);

    const { owner: rival, tenant } = await createTenant();
    actAs(rival);
    const foreign = { tenantSlug: tenant.slug, lessonId: s.lesson.id };
    expect((await listLessonCaptions(foreign))?.serverError).toBe("Lesson not found.");
  });
});

describe("what staff see of it", () => {
  const changes = () => db.contentChange.findMany({ where: { seenAt: null } });
  const clear = async () => {
    const { id: seenById } = await db.user.findFirstOrThrow();
    await db.contentChange.updateMany({ where: { seenAt: null }, data: { seenAt: new Date(), seenById } });
  };

  it("lists a video when it is on the lesson, by its uploader, and when it is replaced or removed", async () => {
    const s = await studio();
    const upload = await start(s);
    host.arrive(upload.uploadUrl);
    await syncVideo(upload.videoId);
    expect(await changes()).toEqual([]);
    // The webhook has no signed-in person.
    actAs(null);
    await post(host.event(host.finish(upload.uploadUrl)));
    expect(await changes()).toMatchObject([
      { courseId: s.course.id, kinds: ["LESSONS"], lastChangedById: s.owner.id },
    ]);

    actAs(s.owner);
    await clear();
    await start(s);
    await cancelLessonVideoUpload(s.ref);
    expect(await changes()).toEqual([]);
    await removeLessonVideo(s.ref);
    expect(await changes()).toHaveLength(1);
    await clear();
    await removeLessonVideo(s.ref);
    expect(await changes()).toEqual([]);
  });

  it("lists every change of captions, and nothing of a course that is only a draft", async () => {
    const s = await studio();
    await withVideo(s);
    for (const change of [
      () => uploadLessonCaptions({ ...s.ref, language: "hi", vtt: "WEBVTT" }),
      () => generateLessonCaptions(s.ref),
      () => removeLessonCaptions({ ...s.ref, language: "hi" }),
    ]) {
      await clear();
      expect((await change())?.serverError).toBeUndefined();
      expect(await changes()).toMatchObject([{ courseId: s.course.id, lastChangedById: s.owner.id }]);
    }
    await clear();
    await withVideo(await studio({ status: "DRAFT" }));
    expect(await changes()).toEqual([]);
  });

  it("refuses an approval when a video became ready after staff opened the page", async () => {
    const s = await studio({ status: "DRAFT" });
    const upload = await start(s);
    expect(
      (await submitCourseForReview({ tenantSlug: s.tenant.slug, courseId: s.course.id }))?.serverError,
    ).toBeUndefined();
    const seen = async () => ({
      updatedAt: (await db.product.findUniqueOrThrow({ where: { id: s.course.id } })).updatedAt,
      changedAt: (await changes())[0]?.lastChangedAt ?? null,
    });
    const before = await seen();
    host.finish(upload.uploadUrl);
    await syncVideo(upload.videoId);
    actAs(await createUser({ role: "ADMIN" }));
    const approve = async (read: Awaited<ReturnType<typeof seen>>) =>
      reviewCourse({ courseId: s.course.id, decision: "PUBLISHED", seen: read });
    expect((await approve(before))?.serverError).toContain("after you opened the page");
    expect((await approve(await seen()))?.serverError).toBeUndefined();
  });

  it("plays on the staff page of the course", async () => {
    const s = await studio({ status: "DRAFT" });
    const open = async () =>
      renderPage(
        CourseForStaffPage({
          params: Promise.resolve({ courseId: s.course.id }),
          searchParams: Promise.resolve({}),
        }),
      );
    const admin = await createUser({ role: "ADMIN" });
    actAs(admin);
    expect(textOf(await open())).toContain("This video isn't available yet");
    actAs(s.owner);
    await withVideo(s);
    actAs(admin);
    expect(await open()).toMatch(/<video[^>]*poster="https:\/\/play\.example\.test\/video1/);
  });
});

it("a course taken off sale: its students keep watching, its free preview stops", async () => {
  const s = await studio();
  await withVideo(s);
  await db.lesson.update({ where: { id: s.lesson.id }, data: { isFreePreview: true } });
  const student = await createUser();
  await enrol(student, s.course.id);
  const visitor = await createUser();
  const kind = async (who: typeof student) => {
    actAs(who);
    return (await refreshLessonVideo({ lessonId: s.lesson.id }))?.data?.kind;
  };
  expect(await kind(visitor)).toBe("hosted");
  actAs(await createUser({ role: "ADMIN" }));
  const down = await takeOffline({
    itemType: "COURSE",
    itemId: s.course.id,
    reason: "Lesson 2 is copied from a book.",
  });
  expect(down?.serverError).toBeUndefined();
  expect(await kind(student)).toBe("hosted");
  expect(await kind(s.owner)).toBe("hosted");
  expect(await kind(visitor)).toBeUndefined();
});
