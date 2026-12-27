import type { Prisma } from "@/generated/prisma/client";
import type { ProjectRunStatus } from "@/generated/prisma/enums";
import { appealBlocker, appealableVerdictSelect, type AppealableVerdict } from "@/lib/learning/appeals";
import { isGrantLive } from "@/lib/learning/enrollment";
import { DAY_MS, isStartedRun } from "@/lib/learning/project-runs";
import { newerLicence, paymentEnded, paymentSelect } from "@/lib/learning/reopen";
import { currentVerdictWhere } from "@/lib/learning/verdict";

/**
 * What a college or company is shown about a person, in its pages and in the files it downloads.
 * Read people, projects, activity and course progress through these, never the stored values. The
 * words are explained to students in `src/lib/consent/organization-notice.ts`: change both together.
 */

/** What `shownPerson` reads of a user. */
export const shownPersonSelect = (organizationId: string) =>
  ({
    name: true,
    email: true,
    memberships: { where: { organizationId }, select: { leftName: true, leftEmail: true } },
  }) satisfies Prisma.UserSelect;

/** A person's name and email, which stay as they were on the day they left (`recordDepartures`). */
export function shownPerson(user: {
  name: string;
  email: string;
  memberships: Array<{ leftName: string | null; leftEmail: string | null }>;
}): { name: string; email: string } {
  const [membership] = user.memberships;
  return {
    name: membership?.leftName ?? user.name,
    email: membership?.leftEmail ?? user.email,
  };
}

export type ProjectResult = "not started" | "in progress" | "passed" | "not completed";

/** What `projectResult` reads of a run. */
export const projectResultSelect = {
  projectId: true,
  status: true,
  projectReviews: { where: currentVerdictWhere("MENTOR_FINAL"), select: appealableVerdictSelect },
  ...paymentSelect,
} satisfies Prisma.ProjectRunSelect;

/**
 * Whether a project did not pass or was stopped is not told apart. One that did not pass is still in
 * progress while the student can appeal it or waits for the answer. When what paid for it ends, every
 * project that was not passed becomes "not completed" at the same moment, so none stands out. A student who
 * moved to another licence can still appeal, so until then the project looks like the unfinished ones that moved.
 */
export function projectResult(
  run: { status: ProjectRunStatus; projectReviews: AppealableVerdict[] } & Parameters<
    typeof newerLicence
  >[0],
  now = new Date(),
): ProjectResult {
  if (run.status === "PASSED") return "passed";
  if (paymentEnded(run, now) && !newerLicence(run, now)) return "not completed";
  if (run.status === "PENDING_KICKOFF") return "not started";
  if (isStartedRun(run.status)) return "in progress";
  const verdict = run.projectReviews[0] ?? null;
  const open = verdict?.appeal?.status === "OPEN" || appealBlocker(run, verdict, now) === null;
  return run.status === "FAILED" && open ? "in progress" : "not completed";
}

/** Never the time itself. */
export function activityLabel(lastActivityAt: Date | null, now = new Date()) {
  const age = lastActivityAt ? now.getTime() - lastActivityAt.getTime() : Infinity;
  if (age <= 7 * DAY_MS) return "active this week";
  return age <= 30 * DAY_MS ? "active this month" : "not active";
}

type Grant = { startsAt: Date; expiresAt: Date | null; revokedAt: Date | null };

/**
 * How far a person is in a course, from what this organization paid for (`ownGrants`). A person has
 * one record per course whoever pays, so once its own access has ended, anything later belongs to
 * someone else: null then, unless the course was finished before. While two pay at the same time
 * their shares cannot be told apart, and both see the same progress.
 */
export function courseView(
  enrollment: { completedAt: Date | null; progressBps: number; lastActivityAt: Date | null },
  ownGrants: Grant[],
  now = new Date(),
) {
  const { completedAt, progressBps, lastActivityAt } = enrollment;
  if (ownGrants.some((grant) => isGrantLive(grant, now))) {
    return {
      live: true,
      completed: completedAt !== null,
      percent: Math.round(progressBps / 100),
      activity: activityLabel(lastActivityAt, now),
    };
  }
  const endedAt = Math.max(
    ...ownGrants.map((g) =>
      Math.min(g.revokedAt?.getTime() ?? Infinity, g.expiresAt?.getTime() ?? Infinity),
    ),
  );
  const completed = completedAt !== null && completedAt.getTime() <= endedAt;
  if (!completed && (lastActivityAt?.getTime() ?? 0) > endedAt) return null;
  return {
    live: false,
    completed,
    percent: completed ? 100 : Math.round(progressBps / 100),
    activity: activityLabel(null),
  };
}
