import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { recordingConsentedUserIds } from "@/lib/consent";
import { db } from "@/lib/db";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { teamClassWhere } from "@/lib/learning/live-access";
import { isRecordingShown, recordingKeptUntil, recordingsOn } from "@/lib/learning/recording-rules";
import { timeIsUp, type Until } from "@/lib/timed-steps";
import { removeVideoIfUnused } from "@/lib/video/assets";
import { signedPlayback, type Playback } from "@/lib/video/playback";

/** A class of a cohort whose students were told that it is recorded. Never a mentor call, a kickoff or a defense. */
export const recordedClassWhere = {
  purpose: "COHORT_CLASS",
  isRecorded: true,
  status: { not: "CANCELLED" },
} satisfies Prisma.LiveSessionWhereInput;

const NOES = {
  where: { purpose: "SESSION_RECORDING", decision: { not: "GRANTED" } },
  select: { recordedAt: true },
} satisfies Prisma.LiveSession$consentRecordsArgs;

/**
 * The recording for its page, or null when there is nothing for this person: students of this cohort whose access is
 * open, while it is shown; the studio's team and platform staff also while it is hidden, because they must check it.
 */
export async function recordingPlayback(
  viewer: { id: string; role?: string | null },
  liveSessionId: string,
  now = new Date(),
): Promise<{ title: string; keptUntil: Date; playback: Playback } | null> {
  if (!(await recordingsOn())) return null;
  const select = {
    title: true,
    scheduledEndAt: true,
    recordingVideoAssetId: true,
    recordingCheckedAt: true,
    recordingVideoAsset: true,
    cohort: { select: { endsAt: true } },
    consentRecords: NOES,
  } satisfies Prisma.LiveSessionSelect;
  const where = { ...recordedClassWhere, id: liveSessionId, recordingVideoAssetId: { not: null } };

  const asTeam = await db.liveSession.findFirst({
    where: { ...where, AND: teamClassWhere(liveSessionId, viewer.id, isPlatformAdmin(viewer.role)) },
    select,
  });
  const session =
    asTeam ??
    (await db.liveSession.findFirst({
      where: {
        ...where,
        cohort: {
          enrollments: { some: { userId: viewer.id, ...accessGrantingEnrollmentWhere(now) } },
        },
      },
      select,
    }));
  if (!session || (!asTeam && !isRecordingShown(session, session.consentRecords, now))) return null;
  return {
    title: session.title,
    keptUntil: recordingKeptUntil(session),
    playback: signedPlayback(session.recordingVideoAsset, now),
  };
}

export type NotAgreed = { name: string; answer: "no" | "none" };

/**
 * Everyone who is or was in the cohort and has not agreed to be recorded in this class. Someone whose access has ended may
 * still have been in the class.
 */
export async function peopleWhoDidNotAgree(liveSessionId: string): Promise<NotAgreed[]> {
  const session = await db.liveSession.findUnique({
    where: { id: liveSessionId },
    select: {
      cohort: { select: { enrollments: { select: { user: { select: { id: true, name: true } } } } } },
      consentRecords: { where: { purpose: "SESSION_RECORDING" }, select: { userId: true } },
    },
  });
  const agreed = new Set(await recordingConsentedUserIds(liveSessionId));
  const answered = new Set(session?.consentRecords.map((r) => r.userId));
  const people = new Map(session?.cohort?.enrollments.map(({ user }) => [user.id, user.name]));
  return [...people]
    .filter(([id]) => !agreed.has(id))
    .map(([id, name]) => ({ name, answer: answered.has(id) ? ("no" as const) : ("none" as const) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The time of the newest answer that is not a yes, or null. Goes to the page with the names, and back with the check. */
export const newestNo = (noes: Array<{ recordedAt: Date }>): Date | null =>
  noes.length === 0 ? null : new Date(Math.max(...noes.map((no) => no.recordedAt.getTime())));

/** Answers and checks of one class take turns, so each has a time that fits what it could see. */
export async function lockRecordedClass(tx: Prisma.TransactionClient, liveSessionId: string) {
  const [row] = await tx.$queryRaw<Array<{ video: string | null }>>`
    SELECT "recording_video_asset_id" AS "video" FROM "live_sessions" WHERE "id" = ${liveSessionId}::uuid FOR UPDATE`;
  return row ?? null;
}

/**
 * The studio says that nobody who did not agree can be seen or heard. `seenNo`: the newest "no" that its page showed. With
 * a newer one nothing changes and `checked` is false: whoever checked did not know of it. `replaces`: a new file is coming,
 * so the present one is taken away in the same step. Otherwise the new check would show the old file again. `replaced` is
 * its id, for `removeVideoIfUnused` after the commit.
 */
export async function markRecordingChecked(input: {
  liveSessionId: string;
  organizationId: string;
  userId: string;
  seenNo: Date | null;
  replaces: boolean;
}): Promise<{ checked: boolean; replaced: string | null }> {
  const { liveSessionId: id, organizationId, seenNo } = input;
  return db.$transaction(async (tx) => {
    const before = await lockRecordedClass(tx, id);
    const { count } = await tx.liveSession.updateMany({
      where: {
        ...recordedClassWhere,
        id,
        organizationId,
        consentRecords: { none: { ...NOES.where, ...(seenNo ? { recordedAt: { gt: seenNo } } : {}) } },
      },
      data: {
        recordingCheckedAt: new Date(),
        recordingCheckedById: input.userId,
        ...(input.replaces ? { recordingVideoAssetId: null } : {}),
      },
    });
    if (count !== 1) return { checked: false, replaced: null };
    return { checked: true, replaced: input.replaces ? (before?.video ?? null) : null };
  });
}

/** Takes the recording away from a class. The file goes when nothing else uses it. */
export async function takeRecordingAway(where: { id: string; organizationId?: string }) {
  const session = await db.liveSession.findFirst({
    where: { ...where, recordingVideoAssetId: { not: null } },
    select: { recordingVideoAssetId: true },
  });
  if (!session?.recordingVideoAssetId) return false;
  const { count } = await db.liveSession.updateMany({
    where: { ...where, recordingVideoAssetId: session.recordingVideoAssetId },
    data: { recordingVideoAssetId: null },
  });
  if (count === 1) await removeVideoIfUnused(session.recordingVideoAssetId);
  return count === 1;
}

/** Deletes recordings whose time is over. Runs also while the feature is switched off. */
export async function clearOldRecordings(now = new Date(), until: Until = Infinity) {
  const candidates = await db.liveSession.findMany({
    where: { recordingVideoAssetId: { not: null }, scheduledEndAt: { lt: now } },
    orderBy: { scheduledEndAt: "asc" },
    select: { id: true, scheduledEndAt: true, cohort: { select: { endsAt: true } } },
  });
  let recordingsDeleted = 0;
  for (const session of candidates) {
    if (timeIsUp(until)) break;
    if (now < recordingKeptUntil(session)) continue;
    if (await takeRecordingAway({ id: session.id })) recordingsDeleted += 1;
  }
  return { recordingsDeleted };
}
