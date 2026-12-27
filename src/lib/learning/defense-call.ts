import "server-only";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import type { KickoffOutcome } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { kickoffMentorWhere, refundHeldKickoff } from "@/lib/learning/kickoff";
import { KICKOFF_WAIT_MINUTES, kickoffState, type KickoffJoin } from "@/lib/learning/kickoff-call";
import { hasOpenRefund, isStartedRun, STARTED_RUN_STATUSES } from "@/lib/learning/project-runs";
import { parseMeetingLink } from "@/lib/meeting-link";

/**
 * The live defense as a call. It is joined like a kickoff: the same people, the same time before and after its start,
 * and the meeting link never leaves the server before it is followed.
 */

export const defenseJoinPath = (projectRunId: string) => `/join/defense/${projectRunId}`;

/** The same, absolute, for calendar entries. */
export const defenseJoinUrl = (projectRunId: string) =>
  new URL(defenseJoinPath(projectRunId), env.NEXT_PUBLIC_APP_URL).href;

export const defenseState = (call: { scheduledStartAt: Date } | null, now: Date) =>
  kickoffState({ mentorKickoffAt: call?.scheduledStartAt ?? null }, now);

/** Why this cannot be reported yet, or null. Whoever says that the other did not come has waited for them. */
export function reportBlocker(call: { scheduledStartAt: Date }, outcome: KickoffOutcome, now: Date): string | null {
  const waited = now.getTime() - call.scheduledStartAt.getTime();
  if (waited < 0) return "You can report on the live defense once its time has come.";
  if (outcome !== "HELD" && waited < KICKOFF_WAIT_MINUTES * 60_000) {
    return `Wait ${KICKOFF_WAIT_MINUTES} minutes from the start before you report that someone did not come.`;
  }
  return null;
}

/** Its time came while a refund was being decided, so nobody could join and it can get another time. */
export const heldByRefund = (
  run: { orderItem: { refunds: Parameters<typeof refundHeldKickoff>[1] } | null },
  call: { scheduledStartAt: Date },
) => refundHeldKickoff({ mentorKickoffAt: call.scheduledStartAt }, run.orderItem?.refunds ?? [], []);

/** What following a defense's join address does, decided again on every visit. */
export async function resolveDefenseJoin(
  projectRunId: string,
  userId: string,
  now = new Date(),
): Promise<KickoffJoin> {
  const partyWhere = {
    id: projectRunId,
    OR: [{ userId }, { mentorAssignments: { some: kickoffMentorWhere(userId) } }],
  } satisfies Prisma.ProjectRunWhereInput;
  const planned = {
    purpose: "DEFENSE",
    outcome: null,
    mentorAssignment: kickoffMentorWhere(),
  } satisfies Prisma.LiveSessionWhereInput;
  const run = await db.projectRun.findFirst({
    where: partyWhere,
    select: {
      userId: true,
      status: true,
      orderItemId: true,
      project: { select: { product: { select: { title: true } } } },
      liveSessions: { where: planned, take: 1, select: { id: true, scheduledStartAt: true } },
    },
  });
  if (!run) return { kind: "not-found" };
  const isStudent = run.userId === userId;
  const about = {
    title: run.project.product.title,
    page: isStudent ? `/learn/projects/${projectRunId}` : `/mentor/instances/${projectRunId}`,
    isStudent,
  };
  if (!isStartedRun(run.status)) return { kind: "closed", ...about };
  if (await hasOpenRefund(db, run.orderItemId)) return { kind: "on-hold", ...about };
  const call = run.liveSessions[0] ?? null;
  const state = defenseState(call, now);
  if (!call || state === "unscheduled") return { kind: "unscheduled", ...about };
  if (state === "over") return { kind: "over", ...about };
  if (state === "upcoming") return { kind: "early", ...about, startsAt: call.scheduledStartAt };

  const open = await db.liveSession.findFirst({
    where: {
      ...planned,
      id: call.id,
      projectRun: { ...partyWhere, status: { in: STARTED_RUN_STATUSES } },
    },
    select: { joinUrl: true },
  });
  // Checked again here, so nothing but a meeting link is ever followed.
  const url = open?.joinUrl ? parseMeetingLink(open.joinUrl) : null;
  return url ? { kind: "go", url } : { kind: "no-link", ...about };
}
