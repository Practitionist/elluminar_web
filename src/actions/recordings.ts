"use server";

import * as Sentry from "@sentry/nextjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { publishedNotice, recordConsent, withdrawConsent } from "@/lib/consent";
import { CLASS_RECORDING_NOTICE } from "@/lib/consent/notices";
import { db } from "@/lib/db";
import {
  lockRecordedClass,
  markRecordingChecked,
  recordedClassWhere,
  recordingPlayback,
  takeRecordingAway,
} from "@/lib/learning/class-recording";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { joinOpensAt, JOIN_OPENS_MINUTES } from "@/lib/learning/live-class";
import { recordingKeptUntil, recordingsOn } from "@/lib/learning/recording-rules";
import { notify } from "@/lib/notices";
import {
  ActionError,
  authActionClient,
  ownerActionClient,
  rateLimit,
  tenantActionClient,
} from "@/lib/safe-action";
import { slugSchema } from "@/lib/validation/tenant";
import { videoFileSchema } from "@/lib/validation/video";
import {
  cancelVideoUpload,
  removeVideoIfUnused,
  startVideoUpload,
  syncVideo,
  VideoUploadError,
} from "@/lib/video/assets";

const editorClient = tenantActionClient("students.teach").use(async ({ next, ctx }) => {
  if (!(await recordingsOn())) throw new ActionError("Classes can't be recorded at the moment.");
  return next({ ctx });
});

const classSchema = z.object({ tenantSlug: slugSchema, liveSessionId: z.uuid() });
const CHECKED = z.literal(true, {
  error: "Confirm that nobody who didn't agree can be seen or heard.",
});

/** The newest "no" on the page of whoever checked; null when there was none. */
const seenNo = z.coerce.date().nullable();

function refuseCheck(tenantSlug: string): never {
  // The page then shows who it was.
  revalidatePath(`/studio/${tenantSlug}/cohorts`);
  throw new ActionError(
    "Somebody said no to being recorded after you opened this page. Look at the list again, and check the recording once more.",
  );
}

/** A class of this studio that is over, whose students knew that it was recorded. */
async function recordedClass(id: string, organizationId: string) {
  const session = await db.liveSession.findFirst({
    where: { ...recordedClassWhere, id, organizationId },
    select: {
      id: true,
      title: true,
      scheduledEndAt: true,
      cohort: { select: { endsAt: true } },
    },
  });
  if (!session) {
    throw new ActionError("Only a class whose students were told before that it is recorded can have a recording.");
  }
  return session;
}

/** Says before a class whether it is recorded. Students are told, and are asked when they join. */
export const setClassRecorded = editorClient
  .inputSchema(classSchema.extend({ recorded: z.boolean() }))
  .action(async ({ parsedInput, ctx }) => {
    const { liveSessionId: id, recorded } = parsedInput;
    await db.$transaction(async (tx) => {
      // From the moment somebody can join, everyone must have been asked the same question.
      const { count } = await tx.liveSession.updateMany({
        where: {
          id,
          organizationId: ctx.tenant.id,
          purpose: "COHORT_CLASS",
          status: "SCHEDULED",
          isRecorded: !recorded,
          scheduledStartAt: { gt: new Date(Date.now() + JOIN_OPENS_MINUTES * 60_000) },
        },
        data: { isRecorded: recorded },
      });
      if (count !== 1) {
        throw new ActionError(
          `This can be changed until ${JOIN_OPENS_MINUTES} minutes before the class, when students can start to join.`,
        );
      }
      const session = await tx.liveSession.findUniqueOrThrow({
        where: { id },
        select: {
          title: true,
          scheduledStartAt: true,
          cohort: {
            select: {
              enrollments: { where: accessGrantingEnrollmentWhere(), select: { userId: true } },
            },
          },
        },
      });
      await notify(tx, (session.cohort?.enrollments ?? []).map(({ userId }) => ({
        userId,
        kind: "class-change" as const,
        startsAt: session.scheduledStartAt,
        category: "LIVE" as const,
        title: recorded
          ? `This class will be recorded: ${session.title}`
          : `This class will not be recorded: ${session.title}`,
        body: recorded
          ? "When you join, you choose whether you agree. You can join either way."
          : "The studio changed its plan.",
        actionUrl: "/learn/classes",
      })));
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/cohorts`);
    return { ok: true };
  });

/** Starts the upload of a recording, once somebody confirmed who is in it. The present one is taken away. */
export const startClassRecording = editorClient
  .use(rateLimit("video-upload", { perOrganization: true }))
  .inputSchema(classSchema.extend({ file: videoFileSchema, checked: CHECKED, seenNo }))
  .action(async ({ parsedInput, ctx }) => {
    const session = await recordedClass(parsedInput.liveSessionId, ctx.tenant.id);
    const now = new Date();
    if (session.scheduledEndAt > now) throw new ActionError("Add the recording after the class.");
    if (recordingKeptUntil(session) <= now) {
      throw new ActionError("This class is too long ago: its recording would be deleted at once.");
    }
    let upload;
    try {
      upload = await startVideoUpload({
        organizationId: ctx.tenant.id,
        uploadedById: ctx.session.user.id,
        target: { liveSessionId: session.id },
        title: session.title,
        sizeBytes: parsedInput.file.sizeBytes,
        claimedSec: parsedInput.file.durationSec,
      });
    } catch (err) {
      if (err instanceof VideoUploadError) throw new ActionError(err.message);
      throw err;
    }
    const { checked, replaced } = await markRecordingChecked({
      liveSessionId: session.id,
      organizationId: ctx.tenant.id,
      userId: ctx.session.user.id,
      seenNo: parsedInput.seenNo,
      replaces: true,
    });
    if (!checked) {
      await cancelVideoUpload(ctx.tenant.id, { liveSessionId: session.id });
      refuseCheck(ctx.tenant.slug);
    }
    if (replaced) await removeVideoIfUnused(replaced);
    return upload;
  });

export const checkClassRecording = editorClient
  .use(rateLimit("video-status"))
  .inputSchema(classSchema)
  .action(async ({ parsedInput, ctx }) => {
    const mine = {
      targetLiveSessionId: parsedInput.liveSessionId,
      organizationId: ctx.tenant.id,
    };
    const upload = await db.videoAsset.findFirst({ where: mine, select: { id: true } });
    if (upload) {
      await syncVideo(upload.id).catch((err) => {
        Sentry.captureException(err, { tags: { vendor: "video-host" } });
      });
    }
    // None left: it is ready and has taken its place, or it was given up.
    const now = await db.videoAsset.findFirst({
      where: mine,
      select: { status: true, failure: true },
    });
    if (!now) revalidatePath(`/studio/${ctx.tenant.slug}/cohorts`);
    return { status: now?.status ?? null, failure: now?.failure ?? null };
  });

export const cancelClassRecording = editorClient
  .inputSchema(classSchema)
  .action(async ({ parsedInput, ctx }) => {
    const session = await recordedClass(parsedInput.liveSessionId, ctx.tenant.id);
    await cancelVideoUpload(ctx.tenant.id, { liveSessionId: session.id });
    revalidatePath(`/studio/${ctx.tenant.slug}/cohorts`);
    return { ok: true };
  });

/** After somebody took back their yes: the studio looked again, and the recording is shown again. */
export const confirmClassRecording = editorClient
  .inputSchema(classSchema.extend({ checked: CHECKED, seenNo }))
  .action(async ({ parsedInput, ctx }) => {
    const session = await recordedClass(parsedInput.liveSessionId, ctx.tenant.id);
    const { checked } = await markRecordingChecked({
      liveSessionId: session.id,
      organizationId: ctx.tenant.id,
      userId: ctx.session.user.id,
      seenNo: parsedInput.seenNo,
      replaces: false,
    });
    if (!checked) refuseCheck(ctx.tenant.slug);
    await writeAudit(db, {
      actorId: ctx.session.user.id,
      actorKind: ctx.membership ? "USER" : "ADMIN",
      organizationId: ctx.tenant.id,
      action: "live_session.recording_checked_again",
      entityType: "LiveSession",
      entityId: session.id,
      changes: [],
    });
    revalidatePath(`/studio/${ctx.tenant.slug}/cohorts`);
    return { ok: true };
  });

export const removeClassRecording = editorClient
  .inputSchema(classSchema)
  .action(async ({ parsedInput, ctx }) => {
    await takeRecordingAway({ id: parsedInput.liveSessionId, organizationId: ctx.tenant.id });
    revalidatePath(`/studio/${ctx.tenant.slug}/cohorts`);
    return { ok: true };
  });

/** New addresses for the player of a recording. The access is checked again. */
export const refreshClassRecording = authActionClient
  .use(rateLimit("video-playback"))
  .inputSchema(z.object({ liveSessionId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    const recording = await recordingPlayback(ctx.session.user, parsedInput.liveSessionId);
    if (!recording) throw new ActionError("You don't have access to this recording any more.");
    return recording.playback;
  });

/** A student's answer before joining a class that is recorded. Either answer lets them in. */
export const answerClassRecording = ownerActionClient
  .inputSchema(z.object({ liveSessionId: z.uuid(), agree: z.boolean() }))
  .action(async ({ parsedInput, ctx }) => {
    const userId = ctx.session.user.id;
    const session = await db.liveSession.findFirst({
      where: {
        ...recordedClassWhere,
        id: parsedInput.liveSessionId,
        cohort: { enrollments: { some: { userId, ...accessGrantingEnrollmentWhere() } } },
      },
      select: { id: true, scheduledStartAt: true },
    });
    if (!session || new Date() < joinOpensAt(session.scheduledStartAt) || !(await recordingsOn())) {
      throw new ActionError("This class can't be joined at the moment.");
    }
    const notice = await publishedNotice("SESSION_RECORDING", CLASS_RECORDING_NOTICE);
    await db.$transaction(async (tx) => {
      await lockRecordedClass(tx, session.id);
      await recordConsent(tx, {
        userId,
        purpose: "SESSION_RECORDING",
        noticeVersionId: notice.id,
        decision: parsedInput.agree ? "GRANTED" : "DECLINED",
        liveSessionId: session.id,
        recordedAt: new Date(),
      });
    });
    return { ok: true };
  });

/** Takes back a yes. The recording is hidden from that moment. Works also while the feature is off. */
export const withdrawRecordingConsent = ownerActionClient
  .inputSchema(z.object({ liveSessionId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    const { liveSessionId } = parsedInput;
    const withdrawn = await db.$transaction(async (tx) => {
      await lockRecordedClass(tx, liveSessionId);
      return withdrawConsent({ userId: ctx.session.user.id, purpose: "SESSION_RECORDING", liveSessionId }, tx);
    });
    if (withdrawn) {
      const session = await db.liveSession.findUnique({
        where: { id: liveSessionId },
        select: { title: true, hostId: true, recordingVideoAssetId: true, organization: { select: { slug: true } } },
      });
      if (session?.recordingVideoAssetId) {
        await notify(db, {
          userId: session.hostId,
          kind: "studio",
          category: "LIVE",
          title: `Recording hidden: ${session.title}`,
          body: "Someone took back their agreement to be recorded. Check the recording or upload a cut version; until then students can't watch it.",
          actionUrl: `/studio/${session.organization.slug}/cohorts`,
        });
      }
    }
    revalidatePath("/account/consent");
    return { withdrawn };
  });
