"use server";

import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { getSession } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { noteChange } from "@/lib/moderation";
import {
  ActionError,
  actionClient,
  adminActionClient,
  rateLimit,
  tenantActionClient,
} from "@/lib/safe-action";
import {
  lessonVideoSchema,
  removeCaptionsSchema,
  startLessonVideoSchema,
  uploadCaptionsSchema,
  videoLimitsSchema,
} from "@/lib/validation/video";
import { getVideoHost } from "@/lib/video";
import {
  cancelVideoUpload,
  clearVideos,
  startVideoUpload,
  syncVideo,
  takeVideosOffLessons,
  VideoUploadError,
} from "@/lib/video/assets";
import { VideoHostError } from "@/lib/video/host";
import { GENERATED_CAPTION_LANGUAGE } from "@/lib/video/limits";
import { lessonPlayback } from "@/lib/video/playback";

const editorClient = tenantActionClient("content.edit");

/** A video lesson this studio may edit. */
async function videoLesson(lessonId: string, organizationId: string) {
  const lesson = await db.lesson.findFirst({
    where: { id: lessonId, organizationId, type: "VIDEO", archivedAt: null },
    select: { id: true, title: true, courseId: true, videoAsset: true },
  });
  if (!lesson) throw new ActionError("Lesson not found.");
  return lesson;
}

/** Gives the browser an address to send the file to. The lesson keeps its present video until the new one is ready. */
export const startLessonVideo = editorClient
  .use(rateLimit("video-upload", { perOrganization: true }))
  .inputSchema(startLessonVideoSchema)
  .action(async ({ parsedInput, ctx }) => {
    const lesson = await videoLesson(parsedInput.lessonId, ctx.tenant.id);
    try {
      return await startVideoUpload({
        organizationId: ctx.tenant.id,
        uploadedById: ctx.session.user.id,
        target: { lessonId: lesson.id },
        title: lesson.title,
        sizeBytes: parsedInput.file.sizeBytes,
        claimedSec: parsedInput.file.durationSec,
      });
    } catch (err) {
      if (err instanceof VideoUploadError) throw new ActionError(err.message);
      throw err;
    }
  });

/** What became of the upload of a lesson. Asks the host, so it also works where no webhook arrives. */
export const checkLessonVideo = editorClient
  .use(rateLimit("video-status"))
  .inputSchema(lessonVideoSchema)
  .action(async ({ parsedInput, ctx }) => {
    const lesson = await videoLesson(parsedInput.lessonId, ctx.tenant.id);
    const upload = await db.videoAsset.findFirst({
      where: { targetLessonId: lesson.id, organizationId: ctx.tenant.id },
      select: { id: true },
    });
    // None left: it is ready and has taken its place, or it was given up.
    if (!upload) return { status: null, failure: null };
    await syncVideo(upload.id).catch((err) => {
      Sentry.captureException(err, { tags: { vendor: "video-host" } });
    });
    const now = await db.videoAsset.findUnique({
      where: { id: upload.id },
      select: { status: true, failure: true },
    });
    const done = !now || now.status === "READY";
    if (done) revalidatePath(`/studio/${ctx.tenant.slug}/courses/${lesson.courseId}`);
    return { status: done ? null : now.status, failure: now?.failure ?? null };
  });

export const cancelLessonVideoUpload = editorClient
  .inputSchema(lessonVideoSchema)
  .action(async ({ parsedInput, ctx }) => {
    const lesson = await videoLesson(parsedInput.lessonId, ctx.tenant.id);
    await cancelVideoUpload(ctx.tenant.id, { lessonId: lesson.id });
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${lesson.courseId}`);
    return { ok: true };
  });

/** Takes the video off a lesson, and gives up an upload. The file is deleted when nothing else uses it. */
export const removeLessonVideo = editorClient
  .inputSchema(lessonVideoSchema)
  .action(async ({ parsedInput, ctx }) => {
    const lesson = await videoLesson(parsedInput.lessonId, ctx.tenant.id);
    const videos = await db.$transaction(async (tx) => {
      const taken = await takeVideosOffLessons(tx, ctx.tenant.id, [lesson.id]);
      // An upload that is given up was never part of the course.
      if (taken.detached.length > 0) {
        await noteChange(tx, {
          organizationId: ctx.tenant.id,
          actorId: ctx.session.user.id,
          item: { courseId: lesson.courseId },
          kinds: ["LESSONS"],
        });
      }
      return taken;
    });
    await clearVideos(videos);
    revalidatePath(`/studio/${ctx.tenant.slug}/courses/${lesson.courseId}`);
    return { ok: true };
  });

/**
 * New addresses for the player of a lesson, whose old ones stop working after some hours. Access is checked again, so
 * someone whose access ended can't go on. Open to visitors, who may watch a free preview and nothing else.
 */
export const refreshLessonVideo = actionClient
  .use(rateLimit("video-playback"))
  .inputSchema(z.object({ lessonId: z.uuid() }))
  .action(async ({ parsedInput }) => {
    const playback = await lessonPlayback((await getSession())?.user ?? null, parsedInput.lessonId);
    if (!playback) throw new ActionError("You don't have access to this video any more.");
    return playback;
  });

/** The uploaded, finished video of a lesson at its host. Captions of a pasted link live with that link. */
async function captionedVideo(lessonId: string, organizationId: string) {
  const { videoAsset: video, courseId } = await videoLesson(lessonId, organizationId);
  const host = getVideoHost();
  if (!video?.providerVideoRef || video.status !== "READY" || video.provider !== host?.provider) {
    throw new ActionError("Upload a video first. Captions can be added when it is ready.");
  }
  return { host, courseId, videoRef: video.providerVideoRef };
}

/**
 * Changes captions, and puts that on the staff list. Captions live at the host, outside our transaction: the change is
 * written before, so that it is never missing, and again after, so that an approval of a page opened in between is refused.
 */
async function changeCaptions<T>(
  ctx: { tenant: { id: string }; session: { user: { id: string } } },
  courseId: string,
  change: () => Promise<T>,
): Promise<T> {
  const note = () =>
    db.$transaction((tx) =>
      noteChange(tx, {
        organizationId: ctx.tenant.id,
        actorId: ctx.session.user.id,
        item: { courseId },
        kinds: ["LESSONS"],
      }),
    );
  await note();
  const result = await atHost(change);
  await note();
  return result;
}

async function atHost<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    Sentry.captureException(err, { tags: { vendor: "video-host" } });
    throw new ActionError(
      err instanceof VideoHostError && err.status === 400
        ? "The video service didn't accept these captions. Check the file and try again."
        : "The video service didn't answer. Please try again.",
    );
  }
}

export const listLessonCaptions = editorClient
  .use(rateLimit("video-status"))
  .inputSchema(lessonVideoSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { host, videoRef } = await captionedVideo(parsedInput.lessonId, ctx.tenant.id);
    return { captions: await atHost(() => host.listCaptions(videoRef)) };
  });

/** Adds the captions of one language, or replaces them. */
export const uploadLessonCaptions = editorClient
  .use(rateLimit("video-upload"))
  .inputSchema(uploadCaptionsSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { host, courseId, videoRef } = await captionedVideo(parsedInput.lessonId, ctx.tenant.id);
    await changeCaptions(ctx, courseId, () =>
      host.uploadCaptions(videoRef, parsedInput.language, parsedInput.vtt),
    );
    return { captions: await atHost(() => host.listCaptions(videoRef)) };
  });

/** The host writes English captions from the speech. It refuses while there are English ones. */
export const generateLessonCaptions = editorClient
  .use(rateLimit("video-upload"))
  .inputSchema(lessonVideoSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { host, courseId, videoRef } = await captionedVideo(parsedInput.lessonId, ctx.tenant.id);
    const captions = await atHost(() => host.listCaptions(videoRef));
    if (captions.some((c) => c.language === GENERATED_CAPTION_LANGUAGE)) {
      throw new ActionError("This video has English captions already. Remove them first.");
    }
    await changeCaptions(ctx, courseId, () =>
      host.generateCaptions(videoRef, GENERATED_CAPTION_LANGUAGE),
    );
    return { captions: await atHost(() => host.listCaptions(videoRef)) };
  });

export const removeLessonCaptions = editorClient
  .inputSchema(removeCaptionsSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { host, courseId, videoRef } = await captionedVideo(parsedInput.lessonId, ctx.tenant.id);
    await changeCaptions(ctx, courseId, () => host.deleteCaptions(videoRef, parsedInput.language));
    return { captions: await atHost(() => host.listCaptions(videoRef)) };
  });

/** Platform admin: how much video a studio may keep, and how much may be watched before staff are warned. */
export const saveVideoLimits = adminActionClient
  .inputSchema(videoLimitsSchema)
  .action(async ({ parsedInput, ctx }) => {
    await db.$transaction(async (tx) => {
      const before = await tx.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
      await tx.platformSettings.update({ where: { id: 1 }, data: parsedInput });
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: "platform.video_limits.saved",
        entityType: "PlatformSettings",
        entityId: "1",
        changes: (["videoStudioMinutes", "videoMonthlyMinutes"] as const).map((field) => ({
          field,
          before: String(before[field]),
          after: String(parsedInput[field]),
        })),
      });
    });
    revalidatePath("/admin/company");
    return { ok: true };
  });
