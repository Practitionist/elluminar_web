import "server-only";

import { CONTENT_TEAM_ROLES } from "@/lib/auth/roles";
import { STUDIO_TENANT_TYPES } from "@/lib/auth/tenant-access";
import { kickoffEvent, liveClassEvent, type CalendarEvent } from "@/lib/calendar";
import { db } from "@/lib/db";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";
import { kickoffJoinUrl } from "@/lib/learning/kickoff-call";
import { STARTED_RUN_STATUSES } from "@/lib/learning/project-runs";

/**
 * The event this person may put in their calendar, or null. The access rule is part of the read, so
 * a stranger's id reads nothing, and the join link never leaves for anyone else. Platform admins see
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
          ...(opts.isPlatformAdmin ? [{ id }] : []),
          { cohort: { enrollments: { some: { userId, ...accessGrantingEnrollmentWhere() } } } },
          {
            organization: {
              type: { in: [...STUDIO_TENANT_TYPES] },
              status: { notIn: ["SUSPENDED", "CLOSED"] },
              memberships: {
                some: { userId, status: "ACTIVE", role: { in: [...CONTENT_TEAM_ROLES] } },
              },
            },
          },
        ],
      },
    });
    return session ? liveClassEvent(session) : null;
  }
  if (kind === "kickoff") {
    const run = await db.projectInstance.findFirst({
      where: {
        id,
        status: { in: STARTED_RUN_STATUSES },
        mentorKickoffAt: { not: null },
        OR: [
          { userId },
          {
            mentorAssignments: {
              some: { unassignedAt: null, mentorProfile: { userId, status: "ACTIVE" } },
            },
          },
        ],
      },
      include: { project: { select: { title: true } } },
    });
    return run?.mentorKickoffAt
      ? kickoffEvent({ ...run, mentorKickoffAt: run.mentorKickoffAt }, kickoffJoinUrl(run.id))
      : null;
  }
  return null;
}
