import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { ActorKind, DayCreditReason, ProjectRunStatus } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { formatIstDate, isoDay, istDay, istDayStart } from "@/lib/ist";
import { plannedCall } from "@/lib/learning/calls";
import { defensePlan, defenseSelect } from "@/lib/learning/defense";
import {
  DAY_MS,
  HOLDING_REFUND_WHERE,
  isStartedRun,
  mentorMissedKickoff,
  OPEN_REVIEW_STATUSES,
  runStateSelect,
  STARTED_RUN_STATUSES,
  vacancyDays,
  vacantSince,
  type KickoffFacts,
  WORKING_MENTOR_STATUSES,
} from "@/lib/learning/project-runs";
import { notify } from "@/lib/notices";

/**
 * Due dates: how long a review may take, the student's one extension, and the days a student gets back
 * because they waited. All of it counts whole days of the Indian calendar. Every day added has a row in
 * `ProjectDayCredit`, which decides what was given already; the audit log only tells the story. Why: ADR 0024.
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
    status: ProjectRunStatus;
    dueAt: Date | null;
    extensionUsed: boolean;
    /** `workNotOpenReason`: before the start a new kickoff sets the date again. */
    notOpen: string | null;
    vacant: boolean;
    refundOpen: boolean;
    markedAgain: boolean;
    /** `readyForFinalMarking`: only the mentor's marking is left. */
    allDone: boolean;
  },
  now: Date,
): string | null {
  if (!isStartedRun(run.status) || !run.dueAt) {
    return "Only a project in progress can get more time.";
  }
  if (run.extensionUsed) {
    return "You have already used your one extension. If you need more time, contact support.";
  }
  if (run.refundOpen) return "You have a refund open for this project. It must be decided first.";
  if (run.markedAgain) return "A different mentor is marking this work again, so nothing is due from you.";
  if (run.vacant) {
    return "You have no mentor now, and your due date will move by the days you wait. You can take the extension once you have a new mentor.";
  }
  if (run.notOpen) return run.notOpen;
  if (run.allDone) return "You have handed in everything your mentor marks, so you don't need more time.";
  // The new date is good until the end of its day, as every due date.
  if (istDay(now) > istDay(run.dueAt) + EXTENSION_DAYS) {
    return "The due date passed too long ago for the extension. Contact support.";
  }
  return null;
}

/** Whether the student took their one extension: the database allows one such row per run. */
export const extensionSelect = {
  dayCredits: { where: { reason: "STUDENT_EXTENSION" }, select: { id: true } },
} satisfies Prisma.ProjectRunSelect;

export const extensionUsed = (run: { dayCredits: Array<{ id: string }> }) => run.dayCredits.length > 0;

/** The licence a run ends with (`endLicensedAccess`): the one that pays for it, or that of the programme seat. */
export const fundingSelect = {
  license: { select: { status: true, endsAt: true } },
  programEnrollment: {
    select: { licenseSeat: { select: { license: { select: { status: true, endsAt: true } } } } },
  },
} satisfies Prisma.ProjectRunSelect;

type FundedRun = Prisma.ProjectRunGetPayload<{ select: typeof fundingSelect }>;

export const fundingLicense = (run: FundedRun) =>
  run.license ?? run.programEnrollment?.licenseSeat?.license ?? null;

/**
 * `next`, a later due date than `dueAt`, but never after the licence that pays for the project: the project ends
 * with it. Refused when the licence has ended or leaves no extra day.
 */
export function capToFunding(
  run: FundedRun,
  dueAt: Date,
  next: Date,
  now: Date,
): { dueAt: Date; blocked: null } | { dueAt: null; blocked: string } {
  const license = fundingLicense(run);
  if (!license) return { dueAt: next, blocked: null };
  if (license.status !== "ACTIVE" || license.endsAt <= now) {
    return {
      dueAt: null,
      blocked: "The licence that pays for this project has ended, so its due date can't be moved.",
    };
  }
  const capped = license.endsAt < next ? license.endsAt : next;
  if (istDay(capped) <= istDay(dueAt)) {
    return {
      dueAt: null,
      blocked: `The licence that pays for this project ends on ${formatIstDate(license.endsAt)}, and the project ends with it, so there is no more time to add.`,
    };
  }
  return { dueAt: capped, blocked: null };
}

/** Days from `from` to `to`, both included, as `istDay` numbers. Empty when `to` is before `from`. */
export type DaySpan = { from: number; to: number };

/** The days after `since`, up to and including today: how late a review is, or how long a refund held a run. */
export const lateSpan = (since: Date, now: Date): DaySpan => ({
  from: istDay(since) + 1,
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

export const spanToText = ({ from, to }: DaySpan) => `${isoDay(from)}/${isoDay(to)}`;

/** Why a student lost days. A late review, a vacancy, a missed kickoff and a refund request can overlap. */
export type LostReason = Extract<
  DayCreditReason,
  "LATE_REVIEW" | "NO_MENTOR" | "MISSED_KICKOFF" | "REFUND_HOLD"
>;
/** Lost days, with the late review or the refund request they come from. */
export type LostSpan = DaySpan & { projectReviewId?: string; refundId?: string };
export type LostDays = Partial<Record<LostReason, LostSpan[]>>;

/** The days that count, per reason. Reasons keep their own days, so one can be undone. */
async function loadDays(tx: Pick<Tx, "projectDayCredit">, projectRunId: string) {
  const rows = await tx.projectDayCredit.findMany({
    where: { projectRunId, takenBackAt: null, fromDay: { not: null } },
    select: { reason: true, fromDay: true, toDay: true },
  });
  const byReason = new Map<DayCreditReason, DaySpan[]>();
  for (const { reason, fromDay, toDay } of rows) {
    // A DATE is read as midnight UTC of that day.
    const span = { from: fromDay!.getTime() / DAY_MS, to: toDay!.getTime() / DAY_MS };
    byReason.set(reason, [...(byReason.get(reason) ?? []), span]);
  }
  return byReason;
}

const union = (byReason: Map<DayCreditReason, DaySpan[]>) => daysNotGiven([...byReason.values()].flat(), []);

/** The days a student got back so far, whatever for. A day lost for two reasons counts once. */
export const daysGivenBack = async (tx: Pick<Tx, "projectDayCredit">, projectRunId: string) =>
  union(await loadDays(tx, projectRunId));

/** The late days, until `now`, of what the mentor owes: an open review, or the final marking. */
export async function lateNow(tx: Tx, projectRunId: string, now: Date): Promise<LostSpan[]> {
  const run = await tx.projectRun.findUniqueOrThrow({
    where: { id: projectRunId },
    select: {
      finalMarkingDueAt: true,
      projectReviews: {
        where: { status: { in: OPEN_REVIEW_STATUSES }, dueAt: { not: null } },
        select: { id: true, dueAt: true },
      },
    },
  });
  return [
    ...(run.finalMarkingDueAt ? [lateSpan(run.finalMarkingDueAt, now)] : []),
    ...run.projectReviews.flatMap(({ id, dueAt }) =>
      dueAt ? [{ ...lateSpan(dueAt, now), projectReviewId: id }] : [],
    ),
  ];
}

type Actor = { userId: string; kind: ActorKind };

type RunRef = { id: string; sellerOrganizationId: string };

/** The history of it, for people. Nothing reads it to decide. */
async function record(
  tx: Tx,
  run: RunRef,
  reason: LostReason,
  field: "days" | "daysTakenBack",
  spans: DaySpan[],
  actor: Actor,
) {
  if (spans.length === 0) return;
  await writeAudit(tx, {
    actorId: actor.userId,
    actorKind: actor.kind,
    organizationId: run.sellerOrganizationId,
    action: DAYS_GIVEN_BACK,
    entityType: "ProjectRun",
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
  const moves = countDays(daysNotGiven(Object.values(lost).flat(), union(known)));
  for (const [key, spans] of Object.entries(lost)) {
    const reason = key as LostReason;
    const had = known.get(reason) ?? [];
    const fresh = spans.flatMap(({ from, to, ...cause }) => {
      const days = daysNotGiven([{ from, to }], had);
      had.push(...days);
      return days.map((span) => ({ ...cause, ...span }));
    });
    await tx.projectDayCredit.createMany({
      data: fresh.map(({ from, to, ...cause }) => ({
        ...cause,
        projectRunId: run.id,
        reason,
        days: to - from + 1,
        fromDay: new Date(from * DAY_MS),
        toDay: new Date(to * DAY_MS),
        givenById: actor.userId,
      })),
    });
    await record(tx, run, reason, "days", fresh, actor);
  }
  return moves;
}

/**
 * Records time that was given and not lost: the due date moved from `from` to `to`. No row when it stays on its day.
 * Call it in the transaction that moves the date. A second extension of a run fails on the database's own rule.
 */
export async function recordTimeGiven(
  tx: Tx,
  given: {
    projectRunId: string;
    reason: Exclude<DayCreditReason, LostReason>;
    from: Date;
    to: Date;
    givenById: string;
    projectReviewId?: string;
  },
) {
  const { from, to, ...credit } = given;
  const days = istDay(to) - istDay(from);
  if (days > 0) await tx.projectDayCredit.create({ data: { ...credit, days } });
}

/** Reviews and the final marking that wait are due 3 days from `from`. */
export async function restartReviews(tx: Tx, projectRunId: string, from: Date) {
  const dueAt = reviewDueAt(from);
  await tx.projectReview.updateMany({
    where: {
      projectRunId,
      status: { in: OPEN_REVIEW_STATUSES },
      dueAt: { not: null },
    },
    data: { dueAt },
  });
  await tx.projectRun.updateMany({
    where: { id: projectRunId, finalMarkingDueAt: { not: null } },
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
  await tx.projectDayCredit.updateMany({
    where: { projectRunId: run.id, reason: "MISSED_KICKOFF", takenBackAt: null },
    data: { takenBackAt: now },
  });
  await record(tx, run, "MISSED_KICKOFF", "daysTakenBack", spans, actor);
  const others = new Map([...known].filter(([reason]) => reason !== "MISSED_KICKOFF"));
  await restartReviews(tx, run.id, now);
  return countDays(daysNotGiven(spans, union(others)));
}

/**
 * What the student has waited for until now, for a review or a mentor, is given back before staff add time
 * counted from today. Whoever takes over later adds only the days after this.
 */
export async function giveWaitingBack(
  tx: Tx,
  run: RunRef,
  actor: Actor,
  now: Date,
): Promise<number> {
  const state = await tx.projectRun.findUniqueOrThrow({
    where: { id: run.id },
    select: runStateSelect,
  });
  const since = vacantSince(state);
  return giveDaysBack(
    tx,
    run,
    {
      LATE_REVIEW: await lateNow(tx, run.id, now),
      NO_MENTOR: since ? [waitSpan(since, vacancyDays(since, now))] : [],
    },
    actor,
  );
}

/** From when a review that waits can be given: now, or the kickoff that opens the work. */
export function reviewsCanStart(run: KickoffFacts, now: Date): Date {
  const opens = mentorMissedKickoff(run)
    ? run.mentorKickoffAt
    : (run.studentMissedKickoffAt ?? run.mentorKickoffAt);
  return opens && opens > now ? opens : now;
}

/** The notice of a due date that moved. */
export const dueDateMoved = (
  run: { id: string; userId: string; project: { product: { title: string } } },
  why: string,
  dueAt: Date,
) => ({
  userId: run.userId,
  kind: "project-change" as const,
  category: "PROJECT" as const,
  title: "Your due date has moved",
  body: `${why} “${run.project.product.title}” is now due on ${formatIstDate(dueAt)}.`,
  actionUrl: `/learn/projects/${run.id}`,
});

/**
 * Before a refund ends a run and cancels its reviews, the days a review was already late when the student asked are
 * given back. They count if the refund fails later and the student keeps the project. The caller holds the run's lock.
 */
export async function giveLateDaysBeforeRefund(
  tx: Tx,
  projectRunId: string,
  askedAt: Date,
  actor: Actor,
): Promise<void> {
  const run = await tx.projectRun.findUniqueOrThrow({
    where: { id: projectRunId },
    select: { id: true, sellerOrganizationId: true, status: true, dueAt: true },
  });
  if (!isStartedRun(run.status) || !run.dueAt) return;
  const late = await lateNow(tx, run.id, askedAt);
  const days = await giveDaysBack(tx, run, { LATE_REVIEW: late }, actor);
  if (days === 0) return;
  await tx.projectRun.updateMany({
    where: { id: run.id, status: run.status },
    data: { dueAt: addDays(run.dueAt, days) },
  });
}

/**
 * A refund request ended and the student keeps the project. Nobody could work since it was made, so the student
 * gets the days back, and what waits for the mentor is due 3 days from now. The caller holds the run's lock.
 */
export async function resumeAfterRefund(
  tx: Tx,
  projectRunId: string,
  refund: { id: string; createdAt: Date },
  actor: Actor,
  now: Date,
): Promise<void> {
  const heldSince = refund.createdAt;
  const run = await tx.projectRun.findUniqueOrThrow({
    where: { id: projectRunId },
    select: {
      ...runStateSelect,
      id: true,
      userId: true,
      sellerOrganizationId: true,
      dueAt: true,
      liveSessions: defenseSelect.liveSessions,
      project: { select: { product: { select: { title: true } } } },
    },
  });
  if (!isStartedRun(run.status)) return;
  // Before the start no time was running, and a new kickoff sets the date again.
  const start = run.studentMissedKickoffAt ?? run.mentorKickoffAt;
  const from = start && start > heldSince ? start : heldSince;
  const days = await giveDaysBack(
    tx,
    run,
    {
      LATE_REVIEW: await lateNow(tx, run.id, heldSince),
      REFUND_HOLD: start && start <= now ? [{ ...lateSpan(from, now), refundId: refund.id }] : [],
    },
    actor,
  );
  // The final marking comes after a defense that is planned.
  const defense = plannedCall(run.liveSessions)?.scheduledStartAt;
  const opensAt = reviewsCanStart(run, now);
  await restartReviews(tx, run.id, defense && defense > opensAt ? defense : opensAt);
  if (days === 0 || !run.dueAt) return;
  const dueAt = addDays(run.dueAt, days);
  await tx.projectRun.updateMany({
    where: { id: run.id, status: run.status },
    data: { dueAt },
  });
  await notify(tx, dueDateMoved(
    run,
    `The refund of your project is off, and your project goes on. You get the days you waited back: ${days}.`,
    dueAt,
  ));
}

/**
 * Runs in which work can go on: a mentor, no refund that holds them, and a kickoff behind them. The last part is
 * `workNotOpenReason` as a query, so that lists can be cut off in the database. The two must agree.
 */
const goingOnWhere = (now: Date) =>
  ({
    status: { in: STARTED_RUN_STATUSES },
    mentorAssignments: { some: ON_DUTY },
    AND: [
      // Written so that a run nobody bought matches.
      {
        OR: [
          { orderItemId: null },
          { orderItem: { is: { refunds: { none: HOLDING_REFUND_WHERE } } } },
        ],
      },
      {
        OR: [
          { kickoffOutcome: "HELD" },
          { kickoffOutcome: null, mentorMissedKickoffAt: null },
          { kickoffOutcome: "STUDENT_ABSENT", mentorMissedKickoffAt: null },
        ],
      },
      {
        OR: [
          { studentMissedKickoffAt: { lte: now } },
          { studentMissedKickoffAt: null, mentorKickoffAt: { lte: now } },
        ],
      },
    ],
  }) satisfies Prisma.ProjectRunWhereInput;

const ON_DUTY = {
  role: "PRIMARY",
  unassignedAt: null,
  mentorProfile: { status: { in: WORKING_MENTOR_STATUSES } },
} satisfies Prisma.MentorAssignmentWhereInput;

const person = { select: { id: true, name: true, erasedAt: true, banned: true } } as const;

/** The last row of the page before, in the order of the lists below: by date, then by run. */
export type DueCursor = { dueAt: Date; projectRunId: string };

/** Which reviews to look at. `due` left out: all that are owed. */
type OwedFilter = {
  after?: DueCursor;
  due?: Prisma.DateTimeFilter;
  mentorUserId?: string;
  projectRunId?: string;
};

/** A review that waits has a row; a final marking has only its date on the run. A run owes one or the other. */
function owedWhere(now: Date, filter: OwedFilter) {
  const { after } = filter;
  const due = filter.due ?? { not: null };
  const run = {
    ...goingOnWhere(now),
    id: filter.projectRunId,
    mentorAssignments: {
      some: { ...ON_DUTY, mentorProfile: { status: { in: WORKING_MENTOR_STATUSES }, userId: filter.mentorUserId } },
    },
  } satisfies Prisma.ProjectRunWhereInput;
  return {
    review: {
      status: { in: OPEN_REVIEW_STATUSES },
      kind: { not: "AI_FIRST_PASS" },
      dueAt: due,
      projectRun: run,
      ...(after && {
        OR: [
          { dueAt: { gt: after.dueAt } },
          { dueAt: after.dueAt, projectRunId: { gt: after.projectRunId } },
        ],
      }),
    } satisfies Prisma.ProjectReviewWhereInput,
    finalMarking: {
      ...run,
      finalMarkingDueAt: due,
      ...(after && {
        OR: [
          { finalMarkingDueAt: { gt: after.dueAt } },
          { finalMarkingDueAt: after.dueAt, id: { gt: after.projectRunId } },
        ],
      }),
    } satisfies Prisma.ProjectRunWhereInput,
  };
}

const defenseFirst = (run: Parameters<typeof defensePlan>[0]) => {
  const { left, undecided } = defensePlan(run);
  return left || undecided !== null;
};

/** Reviews that a mentor owes and could give now, the one due first at the top. At most `take`. */
export async function loadOwedReviews(now: Date, filter: OwedFilter = {}, take = 500) {
  const where = owedWhere(now, filter);
  const select = {
    id: true,
    ...defenseSelect,
    project: { select: { product: { select: { title: true } }, tier: true, defenseRequired: true } },
    user: person,
    mentorAssignments: {
      where: ON_DUTY,
      select: { mentorProfile: { select: { user: person } } },
    },
  } satisfies Prisma.ProjectRunSelect;
  const [reviews, finalMarkings] = await Promise.all([
    db.projectReview.findMany({
      where: where.review,
      orderBy: [{ dueAt: "asc" }, { projectRunId: "asc" }],
      take,
      select: { dueAt: true, projectRun: { select } },
    }),
    db.projectRun.findMany({
      where: where.finalMarking,
      orderBy: [{ finalMarkingDueAt: "asc" }, { id: "asc" }],
      take,
      select: { ...select, finalMarkingDueAt: true },
    }),
  ]);
  return [
    ...reviews.map((r) => ({
      run: r.projectRun,
      dueAt: r.dueAt!,
      what: "review" as const,
    })),
    ...finalMarkings.map((run) => ({
      run,
      dueAt: run.finalMarkingDueAt!,
      // The defense comes first, and the mentor plans it.
      what: defenseFirst(run) ? ("live defense" as const) : ("final marking" as const),
    })),
  ]
    .map(({ run, dueAt, what }) => ({
      projectRunId: run.id,
      title: run.project.product.title,
      student: run.user,
      // The query asks for a run with one.
      mentor: run.mentorAssignments[0]!.mentorProfile.user,
      dueAt,
      what,
    }))
    .sort(
      (a, b) =>
        a.dueAt.getTime() - b.dueAt.getTime() ||
        (a.projectRunId < b.projectRunId ? -1 : 1),
    )
    .slice(0, take);
}
export type OwedReview = Awaited<ReturnType<typeof loadOwedReviews>>[number];

export async function countOwedReviews(now: Date, filter: OwedFilter): Promise<number> {
  const where = owedWhere(now, filter);
  const counts = await Promise.all([
    db.projectReview.count({ where: where.review }),
    db.projectRun.count({ where: where.finalMarking }),
  ]);
  return counts[0] + counts[1];
}

type WorkLeftFilter = {
  due: Prisma.DateTimeFilter;
  projectRunId?: string;
  after?: DueCursor;
};
const workLeftWhere = (now: Date, filter: WorkLeftFilter) =>
  ({
    ...goingOnWhere(now),
    id: filter.projectRunId,
    status: { in: ["IN_PROGRESS", "CHANGES_REQUESTED"] },
    finalMarkingDueAt: null,
    dueAt: filter.due,
    ...(filter.after && {
      OR: [
        { dueAt: { gt: filter.after.dueAt } },
        { dueAt: filter.after.dueAt, id: { gt: filter.after.projectRunId } },
      ],
    }),
  }) satisfies Prisma.ProjectRunWhereInput;

/** Projects going on in which the student has work to hand in and waits for no review, by due date. */
export async function loadRunsWithWorkLeft(now: Date, filter: WorkLeftFilter, take = 500) {
  const runs = await db.projectRun.findMany({
    where: workLeftWhere(now, filter),
    orderBy: [{ dueAt: "asc" }, { id: "asc" }],
    take,
    select: {
      id: true,
      dueAt: true,
      ...extensionSelect,
      project: { select: { product: { select: { title: true } } } },
      user: person,
    },
  });
  return runs.map((run) => ({ ...run, dueAt: run.dueAt!, extensionUsed: extensionUsed(run) }));
}
export type RunWithWorkLeft = Awaited<ReturnType<typeof loadRunsWithWorkLeft>>[number];

export const countRunsWithWorkLeft = (now: Date, filter: WorkLeftFilter) =>
  db.projectRun.count({ where: workLeftWhere(now, filter) });

/** The moments of one Indian day, `days` from today. */
export const dayFromToday = (now: Date, days: number) => {
  const day = istDay(now) + days;
  return { gte: istDayStart(day), lt: istDayStart(day + 1) };
};
