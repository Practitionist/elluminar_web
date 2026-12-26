import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { ActorKind, ProjectInstanceStatus } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { istDay, istDayStart } from "@/lib/ist";
import {
  DAY_MS,
  HOLDING_REFUND_WHERE,
  isStartedRun,
  OPEN_REVIEW_STATUSES,
  STARTED_RUN_STATUSES,
  vacancyDays,
  workNotOpenReason,
} from "@/lib/learning/project-runs";

/**
 * Due dates: how long a review may take, the student's one extension, and the days a student gets back
 * because they waited. All of it counts whole days of the Indian calendar. Why: ADR 0024.
 */

type Tx = Prisma.TransactionClient;

/** A review is due at the end of the third day after the hand-in. */
export const REVIEW_DUE_DAYS = 3;
/** From this many days after the hand-in, staff are told to change the mentor. */
export const CHANGE_MENTOR_AFTER_DAYS = 7;
/** What a student can add to the due date, once per project. */
export const EXTENSION_DAYS = 14;

export const DUE_DATE_EXTENDED = "project.due_date.extended";
export const DUE_DATE_SET_BY_STAFF = "project.due_date.time_added";
const DAYS_GIVEN_BACK = "project.due_date.days_given_back";

export const addDays = (at: Date, days: number) => new Date(at.getTime() + days * DAY_MS);

export const reviewDueAt = (from: Date) =>
  new Date(istDayStart(istDay(from) + REVIEW_DUE_DAYS + 1).getTime() - 1);

export const reviewDaysLate = (dueAt: Date, now: Date) => Math.max(0, istDay(now) - istDay(dueAt));

export const mentorShouldChange = (dueAt: Date, now: Date) =>
  reviewDaysLate(dueAt, now) >= CHANGE_MENTOR_AFTER_DAYS - REVIEW_DUE_DAYS;

/**
 * Why the student cannot take the extension now, or null. The page and the action both ask it. The new
 * date is the old one plus 14 days, so it can still be taken after the due date, until that date is past too.
 */
export function extensionBlocker(
  run: {
    status: ProjectInstanceStatus;
    dueAt: Date | null;
    dueDateExtendedAt: Date | null;
    /** `workNotOpenReason`: before the start a new kickoff sets the date again. */
    notOpen: string | null;
    vacant: boolean;
    refundOpen: boolean;
    markedAgain: boolean;
    allDone: boolean;
  },
  now: Date,
): string | null {
  if (!isStartedRun(run.status) || !run.dueAt) {
    return "Only a project in progress can get more time.";
  }
  if (run.dueDateExtendedAt) {
    return "You have already used your one extension. If you need more time, contact support.";
  }
  if (run.refundOpen) return "You have a refund open for this project. It must be decided first.";
  if (run.markedAgain) return "A different mentor is marking this work again, so nothing is due from you.";
  if (run.vacant) {
    return "You have no mentor now, and your due date will move by the days you wait. You can take the extension once you have a new mentor.";
  }
  if (run.notOpen) return run.notOpen;
  if (run.allDone) return "You have handed in everything, so you don't need more time.";
  if (addDays(run.dueAt, EXTENSION_DAYS) <= now) {
    return "The due date passed too long ago for the extension. Contact support.";
  }
  return null;
}

/** Days from `from` to `to`, both included, as `istDay` numbers. Empty when `to` is before `from`. */
export type DaySpan = { from: number; to: number };

/** The days a review was late, up to and including today. */
export const lateSpan = (dueAt: Date, now: Date): DaySpan => ({
  from: istDay(dueAt) + 1,
  to: istDay(now),
});

/** `days` days from the moment the student began to wait. */
export const waitSpan = (since: Date, days: number): DaySpan => ({
  from: istDay(since),
  to: istDay(since) + days - 1,
});

/** The days in `lost` that are not in `given`, each once. */
export function daysNotGiven(lost: DaySpan[], given: DaySpan[]): DaySpan[] {
  const days = new Set<number>();
  for (const { from, to } of lost) for (let day = from; day <= to; day++) days.add(day);
  for (const { from, to } of given) for (let day = from; day <= to; day++) days.delete(day);
  const spans: DaySpan[] = [];
  for (const day of [...days].sort((a, b) => a - b)) {
    const last = spans.at(-1);
    if (last?.to === day - 1) last.to = day;
    else spans.push({ from: day, to: day });
  }
  return spans;
}

export const countDays = (spans: DaySpan[]) =>
  spans.reduce((sum, { from, to }) => sum + to - from + 1, 0);

const isoDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
export const spanToText = ({ from, to }: DaySpan) => `${isoDay(from)}/${isoDay(to)}`;
export const spanFromText = (text: string): DaySpan => {
  const [from, to] = text.split("/").map((day) => Date.parse(day) / DAY_MS);
  return { from: from!, to: to! };
};

/** Why a student lost days. A late review, a vacancy, a missed kickoff and a refund request can overlap. */
export type LostReason = "LATE_REVIEW" | "NO_MENTOR" | "MISSED_KICKOFF";
export type LostDays = Partial<Record<LostReason, DaySpan[]>>;

type Recorded = Array<{ reason: string; field: "days" | "daysTakenBack"; span: DaySpan }>;

/** What is on record per reason, in the order it was written. Reasons keep their own days, so one can be undone. */
export function replayDays(rows: Recorded): Map<string, DaySpan[]> {
  const byReason = new Map<string, DaySpan[]>();
  for (const { reason, field, span } of rows) {
    const had = byReason.get(reason) ?? [];
    byReason.set(reason, field === "days" ? [...had, span] : daysNotGiven(had, [span]));
  }
  return byReason;
}

async function loadDays(tx: Pick<Tx, "auditLog">, projectInstanceId: string) {
  const rows = await tx.auditLog.findMany({
    where: { entityType: "ProjectInstance", entityId: projectInstanceId, action: DAYS_GIVEN_BACK },
    // Time-ordered ids, and every writer holds the run's lock.
    orderBy: { id: "asc" },
    select: { changes: { select: { field: true, after: true } } },
  });
  return replayDays(
    rows.flatMap(({ changes }) => {
      const reason = changes.find((c) => c.field === "reason")?.after ?? "";
      return changes.flatMap(({ field, after }) =>
        after && (field === "days" || field === "daysTakenBack")
          ? [{ reason, field, span: spanFromText(after) }]
          : [],
      );
    }),
  );
}

const union = (byReason: Map<string, DaySpan[]>) => daysNotGiven([...byReason.values()].flat(), []);

/** The days a student got back so far, whatever for. The audit log keeps them, and cannot be changed. */
export const daysGivenBack = async (tx: Pick<Tx, "auditLog">, projectInstanceId: string) =>
  union(await loadDays(tx, projectInstanceId));

/** The late days of what the mentor owes now: an open review, or the final marking. */
export async function lateNow(tx: Tx, projectInstanceId: string, now: Date): Promise<DaySpan[]> {
  const run = await tx.projectInstance.findUniqueOrThrow({
    where: { id: projectInstanceId },
    select: {
      finalMarkingDueAt: true,
      projectReviews: {
        where: { status: { in: OPEN_REVIEW_STATUSES }, turnaroundTargetAt: { not: null } },
        select: { turnaroundTargetAt: true },
      },
    },
  });
  return [run.finalMarkingDueAt, ...run.projectReviews.map((r) => r.turnaroundTargetAt)].flatMap(
    (dueAt) => (dueAt ? [lateSpan(dueAt, now)] : []),
  );
}

type Actor = { userId: string; kind: ActorKind };

type RunRef = { id: string; organizationId: string };

async function record(
  tx: Tx,
  run: RunRef,
  reason: string,
  field: Recorded[number]["field"],
  spans: DaySpan[],
  actor: Actor,
) {
  if (spans.length === 0) return;
  await writeAudit(tx, {
    actorUserId: actor.userId,
    actorKind: actor.kind,
    organizationId: run.organizationId,
    action: DAYS_GIVEN_BACK,
    entityType: "ProjectInstance",
    entityId: run.id,
    changes: [
      { field: "reason", after: reason },
      ...spans.map((span) => ({ field, after: spanToText(span) })),
    ],
  });
}

/**
 * Records the days a student lost and returns how many of them are new, for the caller to add to the due
 * date in the same transaction. A day lost for two reasons is on record for both and given once. The caller
 * holds the run's lock.
 */
export async function giveDaysBack(
  tx: Tx,
  run: RunRef,
  lost: LostDays,
  actor: Actor,
): Promise<number> {
  const known = await loadDays(tx, run.id);
  for (const [reason, spans] of Object.entries(lost)) {
    const fresh = daysNotGiven(spans, known.get(reason) ?? []);
    await record(tx, run, reason, "days", fresh, actor);
  }
  return countDays(daysNotGiven(Object.values(lost).flat(), union(known)));
}

/** Reviews and the final marking that wait are due 3 days from `from`. */
export async function restartReviews(tx: Tx, projectInstanceId: string, from: Date) {
  const dueAt = reviewDueAt(from);
  await tx.projectReview.updateMany({
    where: {
      projectInstanceId,
      status: { in: OPEN_REVIEW_STATUSES },
      turnaroundTargetAt: { not: null },
    },
    data: { turnaroundTargetAt: dueAt },
  });
  await tx.projectInstance.updateMany({
    where: { id: projectInstanceId, finalMarkingDueAt: { not: null } },
    data: { finalMarkingDueAt: dueAt },
  });
}

/**
 * The days lost to a kickoff the mentor missed, from its time to the new one, with those of a review that was
 * late before that. Reviews that wait can only go on after the new kickoff.
 */
export async function giveMissedKickoffBack(
  tx: Tx,
  run: RunRef,
  from: Date | null,
  next: Date,
  actor: Actor,
  now: Date,
): Promise<number> {
  const lost: LostDays = {
    LATE_REVIEW: await lateNow(tx, run.id, now),
    MISSED_KICKOFF: from ? [waitSpan(from, vacancyDays(from, next))] : [],
  };
  const days = await giveDaysBack(tx, run, lost, actor);
  await restartReviews(tx, run.id, next);
  return days;
}

/**
 * The mentor did not miss the kickoff after all: the days given for that are taken away again, unless they were
 * lost for another reason too. Returns how many. Work is open again, so what waits is due from now.
 */
export async function takeKickoffDaysBack(
  tx: Tx,
  run: RunRef,
  actor: Actor,
  now: Date,
): Promise<number> {
  const known = await loadDays(tx, run.id);
  const spans = daysNotGiven(known.get("MISSED_KICKOFF") ?? [], []);
  await record(tx, run, "MISSED_KICKOFF", "daysTakenBack", spans, actor);
  const others = new Map([...known].filter(([reason]) => reason !== "MISSED_KICKOFF"));
  await restartReviews(tx, run.id, now);
  return countDays(daysNotGiven(spans, union(others)));
}

/** Runs that are going on: a mentor, no refund being decided. Ask `workNotOpenReason` as well. */
const GOING_ON_WHERE = {
  status: { in: STARTED_RUN_STATUSES },
  mentorAssignments: { some: { role: "PRIMARY", unassignedAt: null } },
  // Written so that a run nobody bought matches.
  OR: [
    { orderItemId: null },
    { orderItem: { is: { refunds: { none: HOLDING_REFUND_WHERE } } } },
  ],
} satisfies Prisma.ProjectInstanceWhereInput;

const person = { select: { id: true, name: true, erasedAt: true, banned: true } } as const;

const goingOnSelect = {
  id: true,
  dueAt: true,
  dueDateExtendedAt: true,
  mentorKickoffAt: true,
  kickoffOutcome: true,
  mentorMissedKickoffAt: true,
  studentMissedKickoffAt: true,
  project: { select: { title: true } },
  user: person,
} satisfies Prisma.ProjectInstanceSelect;

/** Every review that a mentor owes and could give now, the one due first at the top. */
export async function loadOwedReviews(
  now: Date,
  filter: { due?: Prisma.DateTimeFilter; mentorUserId?: string; projectInstanceId?: string } = {},
) {
  const due = filter.due ?? { not: null };
  const onDuty = {
    role: "PRIMARY",
    unassignedAt: null,
    mentorProfile: { userId: filter.mentorUserId, status: "ACTIVE" },
  } satisfies Prisma.MentorAssignmentWhereInput;
  const review = {
    status: { in: OPEN_REVIEW_STATUSES },
    kind: { not: "AI_FIRST_PASS" },
    turnaroundTargetAt: due,
  } satisfies Prisma.ProjectReviewWhereInput;
  const runs = await db.projectInstance.findMany({
    where: {
      ...GOING_ON_WHERE,
      id: filter.projectInstanceId,
      mentorAssignments: { some: onDuty },
      AND: { OR: [{ finalMarkingDueAt: due }, { projectReviews: { some: review } }] },
    },
    select: {
      ...goingOnSelect,
      finalMarkingDueAt: true,
      projectReviews: { where: review, select: { turnaroundTargetAt: true } },
      mentorAssignments: {
        where: onDuty,
        select: { mentorProfile: { select: { user: person } } },
      },
    },
  });
  return runs
    .flatMap((run) => {
      const step = run.projectReviews[0]?.turnaroundTargetAt;
      const dueAt = step ?? run.finalMarkingDueAt;
      const mentor = run.mentorAssignments[0]?.mentorProfile.user;
      if (!dueAt || !mentor || workNotOpenReason(run, now)) return [];
      return [
        {
          projectInstanceId: run.id,
          title: run.project.title,
          student: run.user,
          mentor,
          dueAt,
          what: step ? ("review" as const) : ("final marking" as const),
        },
      ];
    })
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
}
export type OwedReview = Awaited<ReturnType<typeof loadOwedReviews>>[number];

/** Projects going on in which the student has work to hand in and waits for no review, by due date. */
export async function loadRunsWithWorkLeft(
  now: Date,
  filter: { due: Prisma.DateTimeFilter; projectInstanceId?: string },
) {
  const runs = await db.projectInstance.findMany({
    where: {
      ...GOING_ON_WHERE,
      id: filter.projectInstanceId,
      status: { in: ["IN_PROGRESS", "CHANGES_REQUESTED"] },
      finalMarkingDueAt: null,
      dueAt: filter.due,
    },
    orderBy: { dueAt: "asc" },
    select: goingOnSelect,
  });
  return runs.flatMap(({ dueAt, ...run }) =>
    dueAt && !workNotOpenReason(run, now) ? [{ ...run, dueAt }] : [],
  );
}
export type RunWithWorkLeft = Awaited<ReturnType<typeof loadRunsWithWorkLeft>>[number];

/** The moments of one Indian day, `days` from today. */
export const dayFromToday = (now: Date, days: number) => {
  const day = istDay(now) + days;
  return { gte: istDayStart(day), lt: istDayStart(day + 1) };
};
