import "server-only";

import * as Sentry from "@sentry/nextjs";

import type { VideoProvider, VideoStatus } from "@/generated/prisma/enums";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { isPublicItem } from "@/lib/catalog-visibility";
import { resolveCourseAccess } from "@/lib/commerce/entitlements";
import { db } from "@/lib/db";
import { isLessonUnlocked } from "@/lib/learning/lesson-access";
import { teamStudioWhere } from "@/lib/learning/live-access";
import { getVideoHost } from "@/lib/video";

export type Playback =
  | { kind: "link"; url: string }
  /** `expiresAt` is when the addresses stop working; the player asks for new ones before that. */
  | { kind: "hosted"; hlsUrl: string; posterUrl: string; expiresAt: string }
  /** No video yet, or it can't be shown at the moment. */
  | { kind: "none" };

/** Null for a visitor who isn't signed in. */
type Viewer = { id: string; role?: string | null } | null;

const HOUR = 3_600_000;
const LONGEST_MS = 6 * HOUR;

/** Long enough to watch the video once without a break, never longer than six hours. */
export function playbackEnds(durationSec: number, now = new Date()): Date {
  return new Date(now.getTime() + Math.min(durationSec * 1000 + HOUR, LONGEST_MS));
}

/** Makes the addresses. Only for callers that have just checked that this person may watch this video. */
export function signedPlayback(
  video: {
    provider: VideoProvider;
    status: VideoStatus;
    providerVideoRef: string | null;
    playbackUrl: string | null;
    durationSec: number | null;
  } | null,
  now = new Date(),
): Playback {
  if (!video) return { kind: "none" };
  if (video.provider === "EXTERNAL") {
    return video.playbackUrl ? { kind: "link", url: video.playbackUrl } : { kind: "none" };
  }
  const host = getVideoHost();
  if (video.status !== "READY" || !video.providerVideoRef || host?.provider !== video.provider) {
    return { kind: "none" };
  }
  const expiresAt = playbackEnds(video.durationSec ?? 0, now);
  try {
    const addresses = host.signPlayback(video.providerVideoRef, expiresAt);
    return { kind: "hosted", ...addresses, expiresAt: expiresAt.toISOString() };
  } catch (err) {
    // A wrong key in the settings. The rest of the page still works.
    Sentry.captureException(err, { tags: { vendor: "video-host" } });
    return { kind: "none" };
  }
}

/**
 * Whether this person may watch a lesson of a course: the studio's content team and platform staff always; anyone, also
 * without an account, for a free preview of a course that is on sale; a student with access once the lesson is unlocked.
 */
async function mayWatchLesson(
  viewer: Viewer,
  lesson: {
    id: string;
    courseId: string;
    isFreePreview: boolean;
    releaseAt: Date | null;
    releaseAfterDays: number | null;
    course: {
      product: { status: string } & Pick<Parameters<typeof isPublicItem>[0], "visibility">;
      organization: Parameters<typeof isPublicItem>[0]["organization"];
    };
  },
): Promise<boolean> {
  if (isPlatformAdmin(viewer?.role)) return true;
  const { product, organization } = lesson.course;
  if (
    lesson.isFreePreview &&
    product.status === "PUBLISHED" &&
    isPublicItem({ visibility: product.visibility, organization })
  ) {
    return true;
  }
  if (!viewer) return false;
  const { access, enrollment } = await resolveCourseAccess(viewer.id, lesson.courseId);
  if (access && isLessonUnlocked(lesson, enrollment).unlocked) return true;
  const team = await db.lesson.count({
    where: { id: lesson.id, organization: teamStudioWhere(viewer.id, "content.edit") },
  });
  return team > 0;
}

/** What the player of a lesson needs, or null when this person may not watch it. Checked again on every call. */
export async function lessonPlayback(viewer: Viewer, lessonId: string): Promise<Playback | null> {
  const lesson = await db.lesson.findFirst({
    where: { id: lessonId, type: "VIDEO", archivedAt: null },
    select: {
      id: true,
      courseId: true,
      isFreePreview: true,
      releaseAt: true,
      releaseAfterDays: true,
      videoAsset: true,
      course: {
        select: { product: { select: { status: true, visibility: true } }, organization: { select: { status: true, sellStatus: true } } },
      },
    },
  });
  if (!lesson || !(await mayWatchLesson(viewer, lesson))) return null;
  return signedPlayback(lesson.videoAsset);
}
