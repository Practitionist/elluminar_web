import "server-only";

import * as Sentry from "@sentry/nextjs";

import type { Prisma } from "@/generated/prisma/client";
import type { VideoStatus } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { noteChange } from "@/lib/moderation";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { timeIsUp, type Until } from "@/lib/timed-steps";
import { getVideoHost } from "@/lib/video";
import { VideoHostError } from "@/lib/video/host";
import { reservedSeconds, UPLOAD_LIFETIME_MS } from "@/lib/video/limits";

/**
 * The life of an uploaded video:
 *
 *   startVideoUpload      row UPLOAD_PENDING, then UPLOADING once the host has given an address
 *   (the browser sends the file to the host)
 *   syncVideo             asks the host: PROCESSING, READY or FAILED. A webhook, the open editor and the sweeper call it
 *   READY                 only now the lesson or class gets the video, staff see that the course changed, and the video it
 *                         replaces is removed
 *   removeVideoIfUnused   nothing uses it: deleted at the host, then the row
 *
 * What a webhook or a browser says is only a reason to ask the host.
 */

export type VideoTarget = { lessonId: string } | { liveSessionId: string };

const targetWhere = (target: VideoTarget) =>
  "lessonId" in target
    ? { targetLessonId: target.lessonId }
    : { targetLiveSessionId: target.liveSessionId };

/** What the person who uploads is told. */
export class VideoUploadError extends Error {}

/** Videos at a host, which cost storage. A pasted link does not. */
const HOSTED = { provider: { not: "EXTERNAL" } } satisfies Prisma.VideoAssetWhereInput;

/** Seconds of video a studio keeps: the real length of finished ones, the longest possible of the others. */
export async function studioVideoSeconds(
  organizationId: string,
  client: Prisma.TransactionClient | typeof db = db,
): Promise<number> {
  const kept = { ...HOSTED, organizationId, removeRequestedAt: null };
  const [ready, coming] = [
    await client.videoAsset.aggregate({
      where: { ...kept, status: "READY" },
      _sum: { durationSec: true },
    }),
    await client.videoAsset.aggregate({
      where: { ...kept, status: { notIn: ["READY", "FAILED"] } },
      _sum: { reservedSec: true },
    }),
  ];
  return (ready._sum.durationSec ?? 0) + (coming._sum.reservedSec ?? 0);
}

/**
 * Makes room for an upload and gets its address. The caller has checked that the person may edit this studio's
 * content; that the lesson or class is the studio's own is checked here. An upload for the same place that is not
 * finished is given up.
 */
export async function startVideoUpload(input: {
  organizationId: string;
  uploadedById: string;
  target: VideoTarget;
  title: string;
  sizeBytes: number;
  claimedSec: number | null;
}): Promise<{ videoId: string; uploadUrl: string }> {
  const { organizationId, target } = input;
  const host = getVideoHost();
  if (!host) throw new VideoUploadError("Video uploads aren't available right now.");
  const reservedSec = reservedSeconds(input.claimedSec);

  const { videoId, givenUp } = await db.$transaction(async (tx) => {
    // Two uploads of one studio take turns, so that together they can't pass its limit.
    await tx.$queryRaw`SELECT "id" FROM "organizations" WHERE "id" = ${organizationId}::uuid FOR NO KEY UPDATE`;
    const givenUp = await giveUpUploads(tx, { organizationId, ...targetWhere(target) });
    const { videoStudioMinutes } = await tx.platformSettings.findUniqueOrThrow({
      where: { id: 1 },
      select: { videoStudioMinutes: true },
    });
    const kept = await studioVideoSeconds(organizationId, tx);
    if (kept + reservedSec > videoStudioMinutes * 60) {
      const left = Math.max(0, Math.floor(videoStudioMinutes - kept / 60));
      throw new VideoUploadError(
        `Your studio can keep ${videoStudioMinutes} minutes of video and has ${left} left. Remove a video you no longer need, or ask us for more.`,
      );
    }
    const row = await tx.videoAsset.create({
      data: {
        organizationId,
        uploadedById: input.uploadedById,
        provider: host.provider,
        title: input.title,
        sizeBytes: BigInt(input.sizeBytes),
        reservedSec,
        ...targetWhere(target),
      },
      select: { id: true },
    });
    return { videoId: row.id, givenUp };
  });

  try {
    const upload = await host.createUpload({
      reference: videoId,
      sizeBytes: input.sizeBytes,
      maxDurationSec: reservedSec,
      expiresAt: new Date(Date.now() + UPLOAD_LIFETIME_MS),
    });
    const { count } = await db.videoAsset.updateMany({
      where: { id: videoId, status: "UPLOAD_PENDING", removeRequestedAt: null },
      data: { status: "UPLOADING", providerVideoRef: upload.videoRef },
    });
    if (count !== 1) {
      // Given up meanwhile, in another tab. Nobody else knows this address.
      await host.deleteVideo(upload.videoRef);
      throw new VideoUploadError("This upload was replaced by a newer one.");
    }
    return { videoId, uploadUrl: upload.uploadUrl };
  } catch (err) {
    if (err instanceof VideoUploadError) throw err;
    Sentry.captureException(err, { tags: { vendor: "video-host" } });
    // An address that was made but never arrived here can't be used by anyone, and ends by itself.
    await db.videoAsset.deleteMany({ where: { id: videoId, status: "UPLOAD_PENDING" } });
    throw new VideoUploadError(
      err instanceof VideoHostError && err.isFull
        ? "We can't take more video at the moment. We have been told and are making room."
        : "The upload couldn't be started. Please try again.",
    );
  } finally {
    await finishRemovals(givenUp);
  }
}

/** Marks unfinished or failed uploads as given up. Returns their ids for `finishRemovals`, after the commit. */
export async function giveUpUploads(
  tx: Prisma.TransactionClient,
  where: { organizationId: string } & (
    | { targetLessonId: string | { in: string[] } }
    | { targetLiveSessionId: string }
  ),
): Promise<string[]> {
  const rows = await tx.videoAsset.findMany({ where, select: { id: true } });
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  await tx.videoAsset.updateMany({
    where: { ...where, id: { in: ids } },
    data: { targetLessonId: null, targetLiveSessionId: null, removeRequestedAt: new Date() },
  });
  return ids;
}

/** Gives up the upload for one lesson or class. What it has already is kept. */
export async function cancelVideoUpload(organizationId: string, target: VideoTarget): Promise<void> {
  const ids = await db.$transaction((tx) =>
    giveUpUploads(tx, { organizationId, ...targetWhere(target) }),
  );
  await finishRemovals(ids);
}

/** Asks the host about one video and writes down the answer. Returns the status it has now. */
export async function syncVideo(videoId: string, now = new Date()): Promise<VideoStatus | null> {
  const row = await db.videoAsset.findFirst({
    where: { id: videoId, removeRequestedAt: null },
    select: { status: true, provider: true, providerVideoRef: true, createdAt: true },
  });
  if (!row) return null;
  const host = getVideoHost();
  const open = row.status === "UPLOADING" || row.status === "PROCESSING";
  if (!open || !row.providerVideoRef || row.provider !== host?.provider) return row.status;

  const hosted = await host.fetchVideo(row.providerVideoRef);
  const unfinished = {
    id: videoId,
    status: { in: ["UPLOADING", "PROCESSING"] },
    removeRequestedAt: null,
  } satisfies Prisma.VideoAssetWhereInput;

  if (!hosted) {
    // A new video may not be visible everywhere at once.
    if (now.getTime() - row.createdAt.getTime() < 3_600_000) return row.status;
    await db.videoAsset.updateMany({
      where: unfinished,
      data: { status: "FAILED", failure: "MISSING" },
    });
    return "FAILED";
  }
  if (hosted.state === "waiting") return row.status;
  if (hosted.state === "failed") {
    await db.videoAsset.updateMany({
      where: unfinished,
      data: { status: "FAILED", failure: hosted.failure ?? "UNKNOWN" },
    });
    return "FAILED";
  }
  if (hosted.state === "processing" || hosted.durationSec === null) {
    await db.videoAsset.updateMany({
      where: { ...unfinished, status: "UPLOADING" },
      data: { status: "PROCESSING" },
    });
    return "PROCESSING";
  }
  // Anyone with its address could watch it: never shown until somebody has looked.
  if (!hosted.isPrivate) throw new Error(`Video ${videoId} is not private at the host`);

  await markReady(videoId, unfinished, {
    durationSec: Math.ceil(hosted.durationSec),
    sizeBytes: hosted.sizeBytes ? BigInt(hosted.sizeBytes) : undefined,
  });
  return "READY";
}

/**
 * The video becomes READY and takes its place in one transaction; a second call changes nothing. What it replaces is
 * removed afterwards, and so is the video itself when its lesson or class is gone.
 */
async function markReady(
  videoId: string,
  unfinished: Prisma.VideoAssetWhereInput,
  facts: { durationSec: number; sizeBytes?: bigint },
) {
  const unused = await db.$transaction(async (tx) => {
    const { count } = await tx.videoAsset.updateMany({
      where: unfinished,
      data: { status: "READY", ...facts },
    });
    if (count !== 1) return null;
    const { organizationId, uploadedById, targetLessonId, targetLiveSessionId } =
      await tx.videoAsset.findUniqueOrThrow({ where: { id: videoId } });

    let place: { replaced: string | null } | undefined;
    if (targetLessonId) {
      const [lesson] = await tx.$queryRaw<Array<{ replaced: string | null; courseId: string }>>`
        SELECT "video_asset_id" AS "replaced", "course_id" AS "courseId" FROM "lessons"
        WHERE "id" = ${targetLessonId}::uuid AND "organization_id" = ${organizationId}::uuid
          AND "type" = 'VIDEO' AND "archived_at" IS NULL FOR UPDATE`;
      place = lesson;
      if (lesson) {
        await tx.lesson.update({
          where: { id: targetLessonId, organizationId },
          data: { videoAssetId: videoId, durationSec: facts.durationSec },
        });
        // `startVideoUpload` always writes the uploader. Without one, staff could not be told, so nothing is shown.
        if (!uploadedById) throw new Error(`Video ${videoId} has no uploader`);
        await noteChange(tx, {
          organizationId,
          actorId: uploadedById,
          item: { courseId: lesson.courseId },
          kinds: ["LESSONS"],
        });
      }
    } else if (targetLiveSessionId) {
      [place] = await tx.$queryRaw<Array<{ replaced: string | null }>>`
        SELECT "recording_video_asset_id" AS "replaced" FROM "live_sessions"
        WHERE "id" = ${targetLiveSessionId}::uuid AND "organization_id" = ${organizationId}::uuid
          AND "purpose" = 'COHORT_CLASS' AND "is_recorded" AND "recording_checked_at" IS NOT NULL FOR UPDATE`;
      if (place) {
        await tx.liveSession.update({
          where: { id: targetLiveSessionId, organizationId },
          data: { recordingVideoAssetId: videoId },
        });
      }
    }
    await tx.videoAsset.update({
      where: { id: videoId },
      data: { targetLessonId: null, targetLiveSessionId: null },
    });
    return place ? place.replaced : videoId;
  });
  if (unused) await removeVideoIfUnused(unused);
}

/** Videos to remove once a change is committed: unfinished uploads, and videos that lost their lesson. */
export type UnusedVideos = { givenUp: string[]; detached: string[] };
export const NO_VIDEOS: UnusedVideos = { givenUp: [], detached: [] };

/**
 * Takes the videos off lessons that are being deleted or archived, and gives up their uploads. Call `clearVideos` with the
 * answer after the commit.
 */
export async function takeVideosOffLessons(
  tx: Prisma.TransactionClient,
  organizationId: string,
  lessonIds: string[],
): Promise<UnusedVideos> {
  const givenUp = await giveUpUploads(tx, { organizationId, targetLessonId: { in: lessonIds } });
  const lessons = await tx.lesson.findMany({
    where: { id: { in: lessonIds }, organizationId, videoAssetId: { not: null } },
    select: { videoAssetId: true },
  });
  await tx.lesson.updateMany({
    where: { id: { in: lessonIds }, organizationId },
    data: { videoAssetId: null },
  });
  return { givenUp, detached: lessons.flatMap((l) => l.videoAssetId ?? []) };
}

export async function clearVideos(videos: UnusedVideos): Promise<void> {
  await finishRemovals(videos.givenUp);
  for (const id of new Set(videos.detached)) await removeVideoIfUnused(id);
}

/**
 * Removes a video that no lesson, class or upload uses: at the host first, then the row. A row that is being attached at
 * this moment is locked by that attachment, so either it is seen here or the attachment finds the video gone.
 */
export async function removeVideoIfUnused(videoId: string): Promise<boolean> {
  const outcome = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "video_assets" WHERE "id" = ${videoId}::uuid FOR UPDATE`;
    const unused = {
      id: videoId,
      lessons: { none: {} },
      liveRecordings: { none: {} },
      targetLessonId: null,
      targetLiveSessionId: null,
    } satisfies Prisma.VideoAssetWhereInput;
    // A pasted link has nothing at a host.
    const link = await tx.videoAsset.deleteMany({ where: { ...unused, provider: "EXTERNAL" } });
    if (link.count === 1) return "removed" as const;
    const marked = await tx.videoAsset.updateMany({
      where: { ...unused, removeRequestedAt: null },
      data: { removeRequestedAt: new Date() },
    });
    return marked.count === 1 ? ("requested" as const) : ("used" as const);
  });
  if (outcome === "requested") await finishRemovals([videoId]);
  return outcome !== "used";
}

/** Deletes at the host, then the row. What fails, or finds no time, stays marked, and the daily job tries again. */
export async function finishRemovals(videoIds: string[], until: Until = Infinity): Promise<{ removed: number; failed: number }> {
  const result = { removed: 0, failed: 0 };
  if (videoIds.length === 0) return result;
  const host = getVideoHost();
  const rows = await db.videoAsset.findMany({
    where: { id: { in: videoIds }, removeRequestedAt: { not: null } },
    select: { id: true, provider: true, providerVideoRef: true },
  });
  const failures = createRunReporter("video");
  for (const row of rows) {
    if (timeIsUp(until)) break;
    try {
      if (row.providerVideoRef) {
        if (host?.provider !== row.provider) throw new Error("the host of this video is not configured");
        await host.deleteVideo(row.providerVideoRef);
      }
      await db.videoAsset.deleteMany({ where: { id: row.id, removeRequestedAt: { not: null } } });
      result.removed += 1;
    } catch (err) {
      result.failed += 1;
      failures.add("video-removal-failed", err, { videoAssetId: row.id });
    }
  }
  failures.flush();
  return result;
}
