import "server-only";

import { RECORDING_KEEP_DAYS } from "@/lib/consent/notices";
import { db } from "@/lib/db";
import { getVideoHost } from "@/lib/video";

/** The rules for recordings of classes (ADR 0032). Off until the wording is approved. */

export const RECORDINGS_FLAG = "class-recordings";

/** Whether classes can be recorded at all: the switch at /admin/flags is on and there is a video host. */
export async function recordingsOn(): Promise<boolean> {
  if (!getVideoHost()) return false;
  const flag = await db.featureFlag.findUnique({ where: { key: RECORDINGS_FLAG } });
  return flag?.enabled ?? false;
}

const DAY = 86_400_000;

type Times = { scheduledEndAt: Date; cohort: { endsAt: Date | null } | null };

/** A recording is deleted this long after the end of the cohort, or of the class when that is later or has no date. */
export function recordingKeptUntil({ scheduledEndAt, cohort }: Times): Date {
  const end = Math.max(scheduledEndAt.getTime(), cohort?.endsAt?.getTime() ?? 0);
  return new Date(end + RECORDING_KEEP_DAYS * DAY);
}

/**
 * Whether somebody who is not of the studio may see it now. A "no" or a withdrawal that came after the last check hides
 * it at once, until the studio has checked again. `noes` are the answers that are not a yes.
 */
export function isRecordingShown(
  session: Times & { recordingVideoAssetId: string | null; recordingCheckedAt: Date | null },
  noes: Array<{ recordedAt: Date }>,
  now = new Date(),
): boolean {
  const checkedAt = session.recordingCheckedAt;
  return (
    session.recordingVideoAssetId !== null &&
    checkedAt !== null &&
    now < recordingKeptUntil(session) &&
    !noes.some((no) => no.recordedAt >= checkedAt)
  );
}
