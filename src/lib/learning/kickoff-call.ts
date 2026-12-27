import "server-only";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { KICKOFF_MS } from "@/lib/calendar";
import { db } from "@/lib/db";
import { kickoffMentorWhere } from "@/lib/learning/kickoff";
import { hasOpenRefund, isStartedRun, STARTED_RUN_STATUSES } from "@/lib/learning/project-runs";
import { parseMeetingLink } from "@/lib/meeting-link";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";

/**
 * The kickoff as a call. Its time is read from `ProjectRun.mentorKickoffAt`, as the refund rules do; the meeting link
 * is on the mentor's assignment, so it ends when the mentor leaves. The rows of `calls.ts` say the same.
 */

/** The student and the mentor can join from this long before the start until `KICKOFF_MS` after it. */
export const KICKOFF_JOIN_OPENS_MINUTES = 15;

/** How long a mentor waits before reporting that the student did not come. */
export const KICKOFF_WAIT_MINUTES = 15;

/** Staff are told about a missing link when the kickoff is this near. */
const LINK_WARNING_MS = 48 * 3_600_000;

const minutes = (count: number) => count * 60_000;

/** Our own address for joining. The meeting link stays on the server until it is followed. */
export const kickoffJoinPath = (projectRunId: string) => `/join/kickoff/${projectRunId}`;

/** The same, absolute, for calendar entries. */
export const kickoffJoinUrl = (projectRunId: string) =>
  new URL(kickoffJoinPath(projectRunId), env.NEXT_PUBLIC_APP_URL).href;

export type KickoffState = "unscheduled" | "upcoming" | "open" | "over";

export function kickoffState(run: { mentorKickoffAt: Date | null }, now: Date): KickoffState {
  if (!run.mentorKickoffAt) return "unscheduled";
  const untilStart = run.mentorKickoffAt.getTime() - now.getTime();
  if (untilStart > minutes(KICKOFF_JOIN_OPENS_MINUTES)) return "upcoming";
  return untilStart > -KICKOFF_MS ? "open" : "over";
}

/** Why this outcome cannot be reported yet, or null. */
export function outcomeBlocker(
  run: { mentorKickoffAt: Date | null; beforeCall: boolean },
  outcome: "HELD" | "STUDENT_ABSENT" | "MENTOR_ABSENT",
  now: Date,
): string | null {
  if (!run.mentorKickoffAt || run.beforeCall) {
    return "You can report on the kickoff once its time has come.";
  }
  if (
    outcome === "STUDENT_ABSENT" &&
    now.getTime() < run.mentorKickoffAt.getTime() + minutes(KICKOFF_WAIT_MINUTES)
  ) {
    return `Wait ${KICKOFF_WAIT_MINUTES} minutes from the start before you report that the student did not come.`;
  }
  return null;
}

export type KickoffJoin =
  | { kind: "go"; url: string }
  | { kind: "early"; title: string; startsAt: Date; page: string }
  | {
      kind: "unscheduled" | "over" | "closed" | "on-hold" | "no-link";
      title: string;
      page: string;
      isStudent: boolean;
    }
  | { kind: "not-found" };

/**
 * What following a kickoff's join address does, decided again on every visit. The meeting link is only
 * read by a query that also proves the access and the time.
 */
export async function resolveKickoffJoin(
  projectRunId: string,
  userId: string,
  now = new Date(),
): Promise<KickoffJoin> {
  const partyWhere = {
    id: projectRunId,
    OR: [{ userId }, { mentorAssignments: { some: kickoffMentorWhere(userId) } }],
  } satisfies Prisma.ProjectRunWhereInput;
  const run = await db.projectRun.findFirst({
    where: partyWhere,
    select: {
      userId: true,
      status: true,
      mentorKickoffAt: true,
      orderItemId: true,
      project: { select: { product: { select: { title: true } } } },
    },
  });
  if (!run) return { kind: "not-found" };
  const isStudent = run.userId === userId;
  const about = {
    title: run.project.product.title,
    page: isStudent ? `/learn/projects/${projectRunId}` : `/mentor/instances/${projectRunId}`,
    isStudent,
  };
  if (run.status === "PENDING_KICKOFF") return { kind: "unscheduled", ...about };
  if (!isStartedRun(run.status)) return { kind: "closed", ...about };
  // Nothing goes on while staff decide a refund.
  if (await hasOpenRefund(db, run.orderItemId)) return { kind: "on-hold", ...about };
  const state = kickoffState(run, now);
  if (state === "unscheduled" || state === "over") return { kind: state, ...about };
  if (state === "upcoming") return { kind: "early", ...about, startsAt: run.mentorKickoffAt! };

  const host = await db.mentorAssignment.findFirst({
    where: {
      ...kickoffMentorWhere(),
      projectRun: {
        ...partyWhere,
        status: { in: STARTED_RUN_STATUSES },
        mentorKickoffAt: run.mentorKickoffAt,
      },
    },
    select: { kickoffUrl: true },
  });
  // Checked again here, so nothing but a meeting link is ever followed.
  const url = host?.kickoffUrl ? parseMeetingLink(host.kickoffUrl) : null;
  return url ? { kind: "go", url } : { kind: "no-link", ...about };
}

/** The daily look at kickoffs that are near and that nobody could join. Staff get one notice. */
export async function remindAboutKickoffLinks(now = new Date()) {
  const kickoffsWithoutLink = await db.projectRun.count({
    where: {
      status: { in: STARTED_RUN_STATUSES },
      mentorKickoffAt: { gt: now, lte: new Date(now.getTime() + LINK_WARNING_MS) },
      mentorAssignments: { some: { ...kickoffMentorWhere(), kickoffUrl: null } },
    },
  });
  if (kickoffsWithoutLink > 0) {
    await notifyStaffDaily(
      "kickoff-links",
      {
        category: "MENTOR",
        title: "Kickoffs need a meeting link",
        body: `Kickoffs in the next 2 days without a meeting link: ${kickoffsWithoutLink}. Ask the mentor for one, or add it yourself.`,
        actionUrl: "/admin/projects",
      },
      now,
    );
  }
  return { kickoffsWithoutLink };
}
