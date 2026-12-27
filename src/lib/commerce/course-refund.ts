import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { formatIstDateTime } from "@/lib/ist";
import { REFUND_RULE_VERSION, refundRuleOf } from "@/lib/commerce/refund-rule";
import { earnedWithoutRefundedPurchase } from "@/lib/credentials/revoke";
import { HOLDING_REFUND_WHERE } from "@/lib/learning/project-runs";

/**
 * Whether a course or cohort seat can still be refunded. `requestRefund` asks as of now and
 * `decideRefund` as of the request, so a learner who asked in time does not lose the refund while
 * staff decide, and one whose request never qualified does not get it by being approved.
 */

/** A refund is void once more than this share of the lessons is completed. */
const MAX_CONSUMED = 0.3;

/** Whoever ordered before a move has at least this long from the move to ask, also when the cohort starts sooner. */
export const MOVE_NOTICE_MS = 7 * 86_400_000;

export type CourseRefundState = {
  refundRuleVersion: number;
  refundableUntil: Date | null;
  /** Only for a seat in a cohort: whether it was cancelled, and the moves of its start since the seat was ordered. */
  cohort?: { cancelled: boolean; moves: Array<{ movedAt: Date; from: Date; to: Date }> } | null;
  /** Null when the purchase opened no course. */
  enrollment: {
    completedAt: Date | null;
    /** As it is now, after every move. */
    cohortStartsAt: Date | null;
    lessons: Array<{ id: string; createdAt: Date; archivedAt: Date | null }>;
    /** Lessons the learner completed, and when. */
    completions: Array<{ lessonId: string; completedAt: Date | null }>;
    /** Whether a refund would take a certificate away. */
    certificateEnds?: boolean;
  } | null;
};

/** By the version the course was sold under. */
const RULES: Record<number, (state: CourseRefundState, at: Date) => string | null> = {
  1: courseRefundBlockerV1,
};

export type CourseRefundTerms = {
  /** What the refund stands on: its window, or what we did to the cohort. */
  why: "WINDOW" | "COHORT_MOVED" | "COHORT_CANCELLED";
  /** The reason in words for the learner, or null when the refund is allowed. */
  blocked: string | null;
  /** The last moment at which it can be asked for, unless too many lessons are completed before. Null: no such moment. */
  until: Date | null;
  /** Only in a cancelled cohort, for whoever completed the course: the refund is theirs to ask for, and is never made by itself. */
  finished?: { certificateEnds: boolean };
};

const justBefore = (date: Date) => new Date(date.getTime() - 1);
const latest = (dates: Date[]) => new Date(Math.max(...dates.map((d) => d.getTime())));

/**
 * What holds for a sale at a moment. The one answer behind the request, the decision, the Orders page, the course page, what
 * people are told about a move, and when the seller is paid.
 *
 * What we do to a cohort counts whatever version it was sold under, because it only ever gives the buyer more:
 *  - cancelled: all of it, always. The window, the start and completed lessons don't count;
 *  - moved after the seat was ordered: it can be asked for until the latest of what was sold, the start that each move set,
 *    and 7 days after each move. So no later move takes back what an earlier one gave, and they never add up. The start
 *    ends nothing by itself then. The share of completed lessons and a completed course count as before.
 */
export function courseRefundTerms(state: CourseRefundState, at: Date): CourseRefundTerms {
  const rule = refundRuleOf(RULES, state.refundRuleVersion);
  const { enrollment } = state;
  if (state.cohort?.cancelled) {
    const isFinished = enrollment?.completedAt != null && enrollment.completedAt <= at;
    return {
      why: "COHORT_CANCELLED",
      blocked: null,
      until: null,
      ...(isFinished ? { finished: { certificateEnds: enrollment.certificateEnds ?? false } } : {}),
    };
  }
  const moves = [...(state.cohort?.moves ?? [])].sort((a, b) => a.movedAt.getTime() - b.movedAt.getTime());
  const made = moves.filter((m) => m.movedAt <= at);
  // Before a move, the start was still the one that it changed.
  const startsAt = moves.find((m) => m.movedAt > at)?.from ?? enrollment?.cohortStartsAt ?? null;
  const soldStart = made[0]?.from ?? startsAt;
  const window = state.refundableUntil;
  const sold = window && soldStart && justBefore(soldStart) < window ? justBefore(soldStart) : window;
  if (made.length === 0) {
    return {
      why: "WINDOW",
      blocked: rule({ ...state, enrollment: enrollment && { ...enrollment, cohortStartsAt: startsAt } }, at),
      until: sold,
    };
  }
  const until = latest([
    ...(sold ? [sold] : []),
    ...made.flatMap((m) => [justBefore(m.to), new Date(m.movedAt.getTime() + MOVE_NOTICE_MS)]),
  ]);
  return {
    why: sold && until <= sold ? "WINDOW" : "COHORT_MOVED",
    blocked: rule(
      { ...state, refundableUntil: until, enrollment: enrollment && { ...enrollment, cohortStartsAt: null } },
      at,
    ),
    until,
  };
}

const AS_LONG_AS = "as long as you have completed no more than 30% of the lessons";

/** What the buyer reads beside their order. To the minute, because the rule is. */
export function courseRefundInWords({ why, blocked, until, finished }: CourseRefundTerms): string {
  if (finished) return `This cohort was cancelled. ${finishedInWords(finished)}`;
  if (why === "COHORT_CANCELLED") return "This cohort was cancelled. You get back everything you paid for it.";
  if (until === null) return "Not refundable.";
  if (blocked) return blocked;
  const moved = why === "COHORT_MOVED" ? "This cohort was moved. " : "";
  return `${moved}Refundable until ${formatIstDateTime(until)}, ${AS_LONG_AS}.`;
}

/** What somebody who completed the course of a cancelled cohort keeps, and what the money would cost them. */
export const finishedInWords = ({ certificateEnds }: { certificateEnds: boolean }) =>
  `You have finished the course, so you keep it${certificateEnds ? " and your certificate" : ""} and don't have to do anything. If you would rather have your money back, ask for a refund on your Orders page: you get back everything you paid. ${
    certificateEnds
      ? "Your access and your certificate then end, and the public page of the certificate says that the purchase was refunded."
      : "Your access then ends."
  }`;

/** What the buyer of a seat can do when its start was moved. `asked`: a refund of it is open already. */
export const movedSeatInWords = ({ terms, asked }: SeatRefund): string =>
  terms.why === "COHORT_CANCELLED"
    ? courseRefundInWords(terms)
    : asked
      ? "A refund of your seat is open already, and we decide about it as before."
      : terms.blocked
        ? `About a refund: ${terms.blocked}`
        : `If the new date doesn't suit you, you can ask for a full refund on your Orders page until ${formatIstDateTime(terms.until!)}, ${AS_LONG_AS}.`;

/** The reason in words for the learner, or null when the refund is allowed. */
export const courseRefundBlocker = (state: CourseRefundState, at: Date): string | null =>
  courseRefundTerms(state, at).blocked;

/** Until when a seat bought at `now` could be refunded, for the course page. Null: not at all. */
export const seatRefundableUntil = (
  seat: { refundWindowDays: number; startsAt: Date },
  now: Date,
): Date | null =>
  seat.refundWindowDays > 0
    ? courseRefundTerms(
        {
          refundRuleVersion: REFUND_RULE_VERSION,
          refundableUntil: new Date(now.getTime() + seat.refundWindowDays * 86_400_000),
          enrollment: { completedAt: null, cohortStartsAt: seat.startsAt, lessons: [], completions: [] },
        },
        now,
      ).until
    : null;

function courseRefundBlockerV1(state: CourseRefundState, at: Date): string | null {
  if (!state.refundableUntil || state.refundableUntil < at) {
    return "The refund window for this item has closed.";
  }
  const { enrollment } = state;
  if (!enrollment) return null;
  const by = (date: Date | null) => date !== null && date <= at;

  const lessons = new Set(
    enrollment.lessons
      .filter((l) => l.createdAt <= at && (l.archivedAt === null || l.archivedAt > at))
      .map((l) => l.id),
  );
  // A completion without a time counts: it cannot be shown to be later than the request.
  const completed = enrollment.completions.filter(
    (c) => lessons.has(c.lessonId) && (c.completedAt === null || by(c.completedAt)),
  ).length;
  if (lessons.size > 0 && completed / lessons.size > MAX_CONSUMED) {
    return "Refunds aren't available once more than 30% of the course is completed.";
  }
  if (by(enrollment.completedAt)) return "Completed courses aren't refundable.";
  if (by(enrollment.cohortStartsAt)) {
    return "Cohort seats aren't refundable after the cohort starts.";
  }
  return null;
}

/** What the rule needs of an order item beside its own columns. */
export const courseRefundInclude = {
  cohort: {
    select: {
      startsAt: true,
      status: true,
      moves: { select: { createdAt: true, fromStartsAt: true, toStartsAt: true } },
    },
  },
  enrollmentGrants: {
    orderBy: { createdAt: "desc" },
    take: 1,
    select: {
      enrollment: {
        select: {
          completedAt: true,
          lessonProgress: {
            where: { status: "COMPLETED" },
            select: { lessonId: true, completedAt: true },
          },
          credentials: { where: { kind: "COURSE", revokedAt: null }, select: { issuedAt: true } },
          grants: {
            select: { orderItemId: true, startsAt: true, expiresAt: true, revokedAt: true, revokeReason: true },
          },
          course: {
            select: { lessons: { select: { id: true, createdAt: true, archivedAt: true } } },
          },
        },
      },
    },
  },
} satisfies Prisma.OrderItemInclude;

export function courseRefundStateOf(
  item: Prisma.OrderItemGetPayload<{ include: typeof courseRefundInclude }>,
): CourseRefundState {
  const enrollment = item.enrollmentGrants[0]?.enrollment;
  return {
    refundRuleVersion: item.refundRuleVersion,
    refundableUntil: item.refundableUntil,
    cohort: item.cohort && {
      cancelled: item.cohort.status === "CANCELLED",
      // The day somebody saw when they ordered is the one that counts, also when they paid a little later.
      moves: item.cohort.moves
        .filter((m) => m.createdAt > item.createdAt)
        .map((m) => ({ movedAt: m.createdAt, from: m.fromStartsAt, to: m.toStartsAt })),
    },
    enrollment: enrollment
      ? {
          completedAt: enrollment.completedAt,
          cohortStartsAt: item.cohort?.startsAt ?? null,
          lessons: enrollment.course.lessons,
          completions: enrollment.lessonProgress,
          certificateEnds: enrollment.credentials.some(
            ({ issuedAt }) =>
              !earnedWithoutRefundedPurchase(
                enrollment.grants.filter((g) => g.orderItemId !== item.id),
                issuedAt,
              ),
          ),
        }
      : null,
  };
}

export async function loadCourseRefundState(
  tx: Prisma.TransactionClient,
  orderItemId: string,
): Promise<CourseRefundState> {
  return courseRefundStateOf(
    await tx.orderItem.findUniqueOrThrow({
      where: { id: orderItemId },
      include: courseRefundInclude,
    }),
  );
}

/** What holds for a seat, and whether somebody asked for its refund already. One that we asked for ourselves is not meant. */
export type SeatRefund = { terms: CourseRefundTerms; asked: boolean };

/** The refund terms of these order lines at one moment. */
export async function seatRefunds(
  client: Pick<Prisma.TransactionClient, "orderItem">,
  orderItemIds: string[],
  at: Date,
): Promise<Map<string, SeatRefund>> {
  if (orderItemIds.length === 0) return new Map();
  const items = await client.orderItem.findMany({
    where: { id: { in: orderItemIds } },
    include: {
      ...courseRefundInclude,
      refunds: {
        where: { requestedById: { not: null }, OR: [...HOLDING_REFUND_WHERE.OR, { status: "PROCESSED" }] },
        select: { id: true },
      },
    },
  });
  return new Map(
    items.map((item) => [
      item.id,
      { terms: courseRefundTerms(courseRefundStateOf(item), at), asked: item.refunds.length > 0 },
    ]),
  );
}
