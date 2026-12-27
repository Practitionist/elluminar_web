import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { getPlatformSettings } from "@/lib/commerce/pricing";
import { db } from "@/lib/db";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { timeIsUp, type Until } from "@/lib/timed-steps";
import { getVideoHost } from "@/lib/video";
import { finishRemovals, removeVideoIfUnused, syncVideo } from "@/lib/video/assets";
import { UPLOAD_LIFETIME_MS } from "@/lib/video/limits";

const MINUTE = 60_000;
const BATCH = 20;
const DAILY_BATCH = 100;

/**
 * Asks the host about videos that should have moved on by now, the one asked about longest ago first. It finds what a
 * lost webhook would have said, and works without webhooks.
 */
export async function sweepVideos(now = new Date(), until: Until = Infinity) {
  const result = { videosAsked: 0, videosReady: 0, videosFailedToAsk: 0 };
  if (!getVideoHost()) return result;
  const rows = await db.videoAsset.findMany({
    where: {
      provider: { not: "EXTERNAL" },
      status: { in: ["UPLOADING", "PROCESSING"] },
      removeRequestedAt: null,
      updatedAt: { lt: new Date(now.getTime() - 10 * MINUTE) },
    },
    orderBy: { updatedAt: "asc" },
    take: BATCH,
    select: { id: true, updatedAt: true },
  });
  const failures = createRunReporter("video");
  for (const row of rows) {
    if (timeIsUp(until)) break;
    // Written before asking, so one that always fails goes to the end of the line.
    const claimed = await db.videoAsset.updateMany({
      where: { id: row.id, updatedAt: row.updatedAt },
      data: { updatedAt: now },
    });
    if (claimed.count !== 1) continue;
    try {
      result.videosAsked += 1;
      if ((await syncVideo(row.id, now)) === "READY") result.videosReady += 1;
    } catch (err) {
      result.videosFailedToAsk += 1;
      failures.add("video-sync-failed", err, { videoAssetId: row.id });
    }
  }
  failures.flush();
  return result;
}

/**
 * Once a day: finishes removals the host refused before, gives up uploads that are not finished after a day, and removes
 * videos that nothing uses. A finished video that a lesson or class has is never touched.
 */
export async function clearUnusedVideos(now = new Date(), until: Until = Infinity) {
  const result = { videosRemoved: 0, videoRemovalsFailed: 0 };
  if (!getVideoHost()) return result;
  const dayAgo = new Date(now.getTime() - UPLOAD_LIFETIME_MS);
  const failures = createRunReporter("video");

  const unfinished = {
    provider: { not: "EXTERNAL" },
    status: { in: ["UPLOAD_PENDING", "UPLOADING"] },
    removeRequestedAt: null,
    createdAt: { lt: dayAgo },
  } satisfies Prisma.VideoAssetWhereInput;
  for (const { id } of await db.videoAsset.findMany({
    where: unfinished,
    orderBy: { createdAt: "asc" },
    take: DAILY_BATCH,
    select: { id: true },
  })) {
    if (timeIsUp(until)) break;
    try {
      // It may have arrived without anybody hearing of it.
      await syncVideo(id, now);
      await db.videoAsset.updateMany({
        where: { ...unfinished, id },
        data: { removeRequestedAt: now, targetLessonId: null, targetLiveSessionId: null },
      });
    } catch (err) {
      failures.add("video-sync-failed", err, { videoAssetId: id });
    }
  }

  const requested = await db.videoAsset.findMany({
    where: { removeRequestedAt: { not: null } },
    orderBy: { removeRequestedAt: "asc" },
    take: DAILY_BATCH,
    select: { id: true },
  });
  const finished = await finishRemovals(requested.map((r) => r.id), until);
  result.videosRemoved += finished.removed;
  result.videoRemovalsFailed += finished.failed;

  for (const { id } of await db.videoAsset.findMany({
    where: {
      provider: { not: "EXTERNAL" },
      removeRequestedAt: null,
      createdAt: { lt: dayAgo },
      lessons: { none: {} },
      liveRecordings: { none: {} },
      targetLessonId: null,
      targetLiveSessionId: null,
    },
    take: DAILY_BATCH,
    select: { id: true },
  })) {
    if (timeIsUp(until)) break;
    if (await removeVideoIfUnused(id)) result.videosRemoved += 1;
  }

  const stuck = await db.videoAsset.findMany({
    where: { provider: { not: "EXTERNAL" }, status: "PROCESSING", createdAt: { lt: dayAgo } },
    take: DAILY_BATCH,
    select: { id: true },
  });
  for (const { id } of stuck) {
    failures.add("video-stuck", new Error("a video is still being prepared after a day"), {
      videoAssetId: id,
    });
  }
  failures.flush();
  return result;
}

/** Staff hear at four fifths, while there is still time to act. */
const WARN_AT = 0.8;
/** A little under a week, as the schedule drifts. */
const REPEAT_AFTER_MS = 7 * 24 * 3_600_000 - 4 * 3_600_000;

const COUNT = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function minutesLevel(watched: number, budget: number): "below" | "near" | "reached" {
  if (watched >= budget) return "reached";
  return watched >= budget * WARN_AT ? "near" : "below";
}

/** Tells staff when the minutes watched this month near the number in the settings. The host bills by the minute. */
export async function remindAboutVideoMinutes(now = new Date()) {
  const host = getVideoHost();
  if (!host) return { videoMinutesStaffTold: 0 };
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const tomorrow = new Date(now.getTime() + 24 * 3_600_000);
  const watched = await host.minutesWatched(monthStart, tomorrow);
  const { videoMonthlyMinutes } = await getPlatformSettings();
  const level = minutesLevel(watched, videoMonthlyMinutes);
  if (level === "below") return { videoMinutesStaffTold: 0 };
  const month = monthStart.toISOString().slice(0, 7);
  const videoMinutesStaffTold = await notifyStaffDaily(
    `video-minutes-${level}-${month}`,
    {
      category: "BILLING",
      title:
        level === "reached"
          ? "Students have watched more video this month than planned"
          : "Video watched this month is nearing the number planned",
      body: `About ${COUNT.format(watched)} of ${COUNT.format(videoMonthlyMinutes)} minutes since the 1st. Nothing stops by itself. Check the bill at the video host, then change the number on the Company page or look at which courses are watched most.`,
      actionUrl: "/admin/company",
    },
    now,
    REPEAT_AFTER_MS,
  );
  return { videoMinutesStaffTold };
}
