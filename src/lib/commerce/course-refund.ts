import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { formatIstDateTime } from "@/lib/ist";
import { REFUND_RULE_VERSION, refundRuleOf } from "@/lib/commerce/refund-rule";

/**
 * Whether a course or cohort seat can still be refunded. `requestRefund` asks as of now and
 * `decideRefund` as of the request, so a learner who asked in time does not lose the refund while
 * staff decide, and one whose request never qualified does not get it by being approved.
 */

/** A refund is void once more than this share of the lessons is completed. */
const MAX_CONSUMED = 0.3;

export type CourseRefundState = {
  refundRuleVersion: number;
  refundableUntil: Date | null;
  /** Only for a seat in a cohort: whether it was cancelled, and when its start was moved since the seat was ordered. */
  cohort?: { cancelled: boolean; movedAt: Date[] } | null;
  /** Null when the purchase opened no course. */
  enrollment: {
    completedAt: Date | null;
    cohortStartsAt: Date | null;
    lessons: Array<{ id: string; createdAt: Date; archivedAt: Date | null }>;
    /** Lessons the learner completed, and when. */
    completions: Array<{ lessonId: string; completedAt: Date | null }>;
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
};

/**
 * What holds for a sale at a moment. The one answer behind the request, the decision, the Orders page and the course page.
 *
 * What we do to a cohort counts whatever version it was sold under, because it only ever gives the buyer more:
 *  - cancelled: all of it, always. The window, the start and completed lessons don't count;
 *  - moved after the seat was ordered: the window stays open until the new start. Everything else holds as before.
 */
export function courseRefundTerms(state: CourseRefundState, at: Date): CourseRefundTerms {
  const rule = refundRuleOf(RULES, state.refundRuleVersion);
  if (state.cohort?.cancelled) return { why: "COHORT_CANCELLED", blocked: null, until: null };
  const startsAt = state.enrollment?.cohortStartsAt ?? null;
  const window = state.refundableUntil;
  const moved =
    startsAt !== null &&
    (window === null || window < startsAt) &&
    (state.cohort?.movedAt.some((movedAt) => movedAt <= at) ?? false);
  const refundableUntil = moved ? startsAt : window;
  const lastBeforeStart = startsAt && new Date(startsAt.getTime() - 1);
  return {
    why: moved ? "COHORT_MOVED" : "WINDOW",
    blocked: rule({ ...state, refundableUntil }, at),
    until:
      refundableUntil && lastBeforeStart && lastBeforeStart < refundableUntil
        ? lastBeforeStart
        : refundableUntil,
  };
}

/** What the buyer reads beside their order. To the minute, because the rule is. */
export function courseRefundInWords({ why, blocked, until }: CourseRefundTerms): string {
  if (why === "COHORT_CANCELLED") return "This cohort was cancelled. You get back everything you paid for it.";
  if (until === null) return "Not refundable.";
  if (blocked) return blocked;
  const moved = why === "COHORT_MOVED" ? "This cohort was moved. " : "";
  return `${moved}Refundable until ${formatIstDateTime(until)}, as long as you have completed no more than 30% of the lessons.`;
}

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
    select: { startsAt: true, status: true, moves: { select: { createdAt: true } } },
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
      movedAt: item.cohort.moves.map((m) => m.createdAt).filter((movedAt) => movedAt > item.createdAt),
    },
    enrollment: enrollment
      ? {
          completedAt: enrollment.completedAt,
          cohortStartsAt: item.cohort?.startsAt ?? null,
          lessons: enrollment.course.lessons,
          completions: enrollment.lessonProgress,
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
