import "server-only";

import { defenseEvent, kickoffEvent, liveClassEvent, type CalendarEvent } from "@/lib/calendar";
import { db } from "@/lib/db";
import { defenseJoinUrl } from "@/lib/learning/defense-call";
import { kickoffMentorWhere } from "@/lib/learning/kickoff";
import { kickoffJoinUrl } from "@/lib/learning/kickoff-call";
import { classJoinUrl, studentClassWhere, teamClassWhere } from "@/lib/learning/live-access";
import { STARTED_RUN_STATUSES, WORKING_MENTOR_STATUSES } from "@/lib/learning/project-runs";

/**
 * The event this person may put in their calendar, or null. The access rule is part of the read, so
 * a stranger's id reads nothing. A class entry carries our join address, never the meeting link. Platform admins see
 * every studio's classes on its page, so they can download them too.
 */
export async function findCalendarEvent(
  kind: string,
  id: string,
  userId: string,
  opts: { isPlatformAdmin?: boolean } = {},
): Promise<CalendarEvent | null> {
  if (kind === "class") {
    const session = await db.liveSession.findFirst({
      where: {
        id,
        purpose: "COHORT_CLASS",
        status: { in: ["SCHEDULED", "LIVE"] },
        OR: [
          studentClassWhere(userId),
          teamClassWhere(id, userId, opts.isPlatformAdmin),
        ],
      },
    });
    return session ? liveClassEvent(session, classJoinUrl(session.id)) : null;
  }
  if (kind === "kickoff") {
    const run = await db.projectRun.findFirst({
      where: {
        id,
        status: { in: STARTED_RUN_STATUSES },
        mentorKickoffAt: { not: null },
        OR: [
          { userId },
          {
            mentorAssignments: {
              some: { unassignedAt: null, mentorProfile: { userId, status: { in: WORKING_MENTOR_STATUSES } } },
            },
          },
        ],
      },
      include: { project: { select: { product: { select: { title: true } } } } },
    });
    return run?.mentorKickoffAt
      ? kickoffEvent({ ...run, mentorKickoffAt: run.mentorKickoffAt }, kickoffJoinUrl(run.id))
      : null;
  }
  if (kind === "defense") {
    const run = await db.projectRun.findFirst({
      where: {
        id,
        status: { in: STARTED_RUN_STATUSES },
        OR: [{ userId }, { mentorAssignments: { some: kickoffMentorWhere(userId) } }],
      },
      select: {
        id: true,
        createdAt: true,
        project: { select: { product: { select: { title: true } } } },
        liveSessions: { where: { purpose: "DEFENSE", outcome: null }, take: 1 },
      },
    });
    const call = run?.liveSessions[0];
    return run && call ? defenseEvent(run, call, defenseJoinUrl(run.id)) : null;
  }
  return null;
}
