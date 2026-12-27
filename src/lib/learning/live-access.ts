import "server-only";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { rolesWith, type RightOn } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { classState, JOIN_OPENS_MINUTES, joinPath } from "@/lib/learning/live-class";
import { NOT_A_CALL } from "@/lib/learning/project-runs";
import { isRecordingShown, recordingsOn } from "@/lib/learning/recording-rules";
import { parseMeetingLink } from "@/lib/meeting-link";

/** The absolute join address, for calendar entries. */
export const classJoinUrl = (liveSessionId: string) =>
  new URL(joinPath(liveSessionId), env.NEXT_PUBLIC_APP_URL).href;

/** Classes this person has access to as a student, at `now`. */
export function studentClassWhere(userId: string, now = new Date()) {
  return {
    OR: [
      { cohort: { enrollments: { some: { userId, ...accessGrantingEnrollmentWhere(now) } } } },
      { projectRun: { userId, status: { notIn: ["REFUNDED", "WITHDRAWN"] } }, ...NOT_A_CALL },
    ],
  } satisfies Prisma.LiveSessionWhereInput;
}

/** Studios where this person has a right of the studio's team, as long as the studio may work. */
export const teamStudioWhere = (userId: string, right: RightOn<"sell">) =>
  ({
    sellStatus: { in: ["PENDING", "APPROVED"] },
    status: { notIn: ["SUSPENDED", "CLOSED"] },
    memberships: {
      some: { userId, status: "ACTIVE", role: { in: rolesWith(right) } },
    },
  }) satisfies Prisma.OrganizationWhereInput;

/** Classes of a studio whose content team this person is in. Platform admins have every class. A mentor's call is no class. */
export function teamClassWhere(
  liveSessionId: string,
  userId: string,
  isPlatformAdmin = false,
): Prisma.LiveSessionWhereInput {
  if (isPlatformAdmin) return { id: liveSessionId, ...NOT_A_CALL };
  return { organization: teamStudioWhere(userId, "students.teach"), ...NOT_A_CALL };
}

export type JoinResult =
  | { kind: "go"; url: string }
  | { kind: "early"; title: string; startsAt: Date }
  | { kind: "ended" | "cancelled"; title: string }
  /** The class is recorded and this student has not said yet whether they agree. */
  | { kind: "ask-recording"; title: string }
  | { kind: "no-link"; title: string; studioSlug: string | null }
  | { kind: "not-found" };

/**
 * What following a join address does. The meeting link is only read by a query that also proves the
 * access: the studio's team at any time unless cancelled, a student while the class can be joined.
 */
export async function resolveJoin(
  liveSessionId: string,
  userId: string,
  opts: { isPlatformAdmin?: boolean; now?: Date } = {},
): Promise<JoinResult> {
  const now = opts.now ?? new Date();
  const team = teamClassWhere(liveSessionId, userId, opts.isPlatformAdmin);
  const select = {
    title: true,
    joinUrl: true,
    isRecorded: true,
    organization: { select: { slug: true } },
    consentRecords: { where: { userId, purpose: "SESSION_RECORDING" }, take: 1, select: { id: true } },
  } satisfies Prisma.LiveSessionSelect;

  const asTeam = await db.liveSession.findFirst({
    where: { id: liveSessionId, status: { not: "CANCELLED" }, AND: team },
    select,
  });
  const row =
    asTeam ??
    (await db.liveSession.findFirst({
      where: {
        id: liveSessionId,
        status: { in: ["SCHEDULED", "LIVE"] },
        scheduledStartAt: { lte: new Date(now.getTime() + JOIN_OPENS_MINUTES * 60_000) },
        scheduledEndAt: { gt: now },
        AND: studentClassWhere(userId, now),
      },
      select,
    }));
  if (row) {
    // Any answer lets them in, a no as well.
    if (!asTeam && row.isRecorded && row.consentRecords.length === 0 && (await recordingsOn())) {
      return { kind: "ask-recording", title: row.title };
    }
    // Checked again here: a link saved before the check existed may be anything.
    const url = row.joinUrl ? parseMeetingLink(row.joinUrl) : null;
    if (url) return { kind: "go", url };
    return { kind: "no-link", title: row.title, studioSlug: asTeam ? row.organization.slug : null };
  }

  const known = await db.liveSession.findFirst({
    where: { id: liveSessionId, OR: [studentClassWhere(userId, now), team] },
    select: { title: true, status: true, scheduledStartAt: true, scheduledEndAt: true },
  });
  if (!known) return { kind: "not-found" };
  const state = classState(known, now);
  if (state === "ended" || state === "cancelled") return { kind: state, title: known.title };
  return { kind: "early", title: known.title, startsAt: known.scheduledStartAt };
}

/**
 * A student's classes for a page: coming and running ones (cancelled included), or past ones. The
 * meeting link is reduced to whether there is a usable one, so no page can print it.
 */
export async function listStudentClasses(
  userId: string,
  opts: { past?: boolean; courseId?: string; now?: Date } = {},
) {
  const now = opts.now ?? new Date();
  const recordings = await recordingsOn();
  const rows = await db.liveSession.findMany({
    where: {
      courseId: opts.courseId,
      AND: [
        studentClassWhere(userId, now),
        opts.past
          ? { OR: [{ scheduledEndAt: { lte: now } }, { status: "ENDED" }] }
          : { scheduledEndAt: { gt: now }, status: { not: "ENDED" } },
      ],
    },
    orderBy: { scheduledStartAt: opts.past ? "desc" : "asc" },
    take: opts.past ? 50 : undefined,
    include: {
      course: { select: { product: { select: { title: true } } } },
      cohort: { select: { endsAt: true } },
      consentRecords: {
        where: { purpose: "SESSION_RECORDING", decision: { not: "GRANTED" } },
        select: { recordedAt: true },
      },
      recordingLesson: { select: { id: true, courseId: true, archivedAt: true } },
    },
  });
  return rows.map(({ joinUrl, recordingLesson, consentRecords, ...session }) => ({
    ...session,
    isRecorded: recordings && session.isRecorded,
    hasLink: joinUrl !== null && parseMeetingLink(joinUrl) !== null,
    recordingHref:
      recordings && isRecordingShown(session, consentRecords, now)
        ? `/learn/classes/${session.id}/recording`
        : recordingLesson && !recordingLesson.archivedAt
          ? `/learn/courses/${recordingLesson.courseId}?lesson=${recordingLesson.id}`
          : null,
  }));
}

export type StudentClass = Awaited<ReturnType<typeof listStudentClasses>>[number];
