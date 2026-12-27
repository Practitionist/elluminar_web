import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { ProjectTier } from "@/generated/prisma/enums";
import { hasDefense } from "@/lib/commerce/mentor-fees";
import { formatIstDateTime } from "@/lib/ist";
import { callSelect, callsWith, currentCall, inOrder, plannedCall, setOutcome } from "@/lib/learning/calls";

/**
 * The live defense: a call in which the student explains the work, after everything a mentor reviews is handed in and
 * before the final marking. `defensePlan` is the only place that counts. Actions ask it under the run's lock, and pages ask
 * the same. Why: ADR 0040.
 */

/** The first one, and one more after a FAIL. The lowest price of a project covers both. */
export const DEFENSES_INCLUDED = 2;

/** A mentor can plan one at most this far ahead: the student waits for it. Staff have no limit. */
export const MENTOR_DEFENSE_MAX_DAYS = 30;

/** What `defensePlan` reads of a run, with the project's `tier` and `defenseRequired`. */
export const defenseSelect = {
  extraDefenses: true,
  liveSessions: {
    where: { purpose: "DEFENSE", mentorAssignmentId: { not: null } },
    select: {
      ...callSelect,
      joinUrl: true,
      updatedAt: true,
      mentorAssignment: { select: { unassignedAt: true } },
      projectReviews: {
        where: { status: "COMPLETED", secondMarkOfId: null },
        select: { id: true, decision: true, supersededBy: { select: { id: true } } },
      },
    },
  },
} satisfies Prisma.ProjectRunSelect;

export type DefenseCall = Prisma.ProjectRunGetPayload<{
  select: typeof defenseSelect;
}>["liveSessions"][number];

export function defensePlan(run: {
  extraDefenses: number;
  project: { tier: ProjectTier; defenseRequired: boolean };
  liveSessions: DefenseCall[];
}) {
  const calls = inOrder(run.liveSessions);
  const verdicts = calls.flatMap((call) => call.projectReviews);
  const verdict = verdicts.find((review) => review.supersededBy === null) ?? null;
  const passed = verdict?.decision === "PASS";
  const absences = callsWith(calls, "STUDENT_ABSENT").length;
  const allowed = DEFENSES_INCLUDED + run.extraDefenses;
  const last = currentCall(calls);
  const planned = plannedCall(calls) ?? null;
  const needed = hasDefense(run.project);
  return {
    /** The project cannot be passed without one. */
    needed,
    passed,
    /** The review that counts now, which the next one replaces. */
    verdict,
    /** How many were decided. Each of them was paid. */
    used: verdicts.length,
    allowed,
    absences,
    calls,
    planned,
    /** Held, as staff put on record, and its mentor still has to say how it went. A new mentor plans a new one. */
    undecided:
      last?.outcome === "HELD" && last.projectReviews.length === 0 && last.mentorAssignment?.unassignedAt === null
        ? last
        : null,
    /**
     * The student has one to come. Their first missed call is free. After a second one only staff can give another, and
     * that one takes the place of the call missed: it never makes three decided defenses out of two.
     */
    left:
      needed && !passed && absences < allowed && verdicts.length + Math.max(0, absences - 1) < allowed,
  };
}
export type DefensePlan = ReturnType<typeof defensePlan>;

/** Read it under the run's lock to act on it. */
export const loadDefense = async (tx: Pick<Prisma.TransactionClient, "projectRun">, projectRunId: string) =>
  defensePlan(
    await tx.projectRun.findUniqueOrThrow({
      where: { id: projectRunId },
      select: { ...defenseSelect, project: { select: { tier: true, defenseRequired: true } } },
    }),
  );

/**
 * A mentor leaves the run, so the defense planned with them is off and the next mentor plans a new one. Returns the words
 * for the student, or "". The caller holds the run's lock.
 */
export async function callOffDefense(
  tx: Prisma.TransactionClient,
  projectRunId: string,
  by: { userId: string; at: Date },
): Promise<string> {
  const { planned } = await loadDefense(tx, projectRunId);
  if (!planned) return "";
  await setOutcome(tx, planned, "CANCELLED", by);
  return `Your live defense on ${formatIstDateTime(planned.scheduledStartAt)} is off, and your new mentor sets a new time. `;
}

/**
 * The student did all of their part but passed no defense and has none left. Giving the run another marking would then be no
 * help without another defense.
 */
export const defenseUsedUp = (plan: Pick<DefensePlan, "needed" | "passed" | "left">) =>
  plan.needed && !plan.passed && !plan.left;

/** Why the student has no defense to come, in words for staff and the mentor. */
export function noDefenseReason(plan: DefensePlan): string {
  if (!plan.needed) return "This project has no live defense.";
  if (plan.passed) return "The student has passed the live defense.";
  return "The student has used the live defenses that this project includes. Only our team can allow another.";
}

/** Why the final marking has to wait for the defense, or null. `ready`: everything the mentor marks is handed in. */
export function markingWaitsReason(
  plan: Pick<DefensePlan, "planned" | "undecided" | "passed" | "needed" | "left">,
  decision: "PASS" | "FAIL",
  ready: boolean,
): string | null {
  if (plan.planned) return "A live defense is planned. Record how it went before the final marking.";
  if (plan.undecided) return "Record how the live defense went before the final marking.";
  if (!plan.needed || plan.passed) return null;
  if (decision === "PASS") {
    return "This project requires a live defense. Record a passing defense review before issuing a PASS.";
  }
  // Without this a mentor could fail someone who has done their part, and never hear them.
  return ready && plan.left
    ? "The student has handed in everything you mark, so they get their live defense before the final marking."
    : null;
}
