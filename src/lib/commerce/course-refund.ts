import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { refundRuleOf } from "@/lib/commerce/refund-rule";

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

/** The reason in words for the learner, or null when the refund is allowed. */
export const courseRefundBlocker = (state: CourseRefundState, at: Date): string | null =>
  refundRuleOf(RULES, state.refundRuleVersion)(state, at);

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

export async function loadCourseRefundState(
  tx: Prisma.TransactionClient,
  orderItemId: string,
): Promise<CourseRefundState> {
  const item = await tx.orderItem.findUniqueOrThrow({
    where: { id: orderItemId },
    select: {
      refundRuleVersion: true,
      refundableUntil: true,
      enrollmentGrants: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          enrollment: {
            select: {
              completedAt: true,
              cohort: { select: { startsAt: true } },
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
    },
  });
  const enrollment = item.enrollmentGrants[0]?.enrollment;
  return {
    refundRuleVersion: item.refundRuleVersion,
    refundableUntil: item.refundableUntil,
    enrollment: enrollment
      ? {
          completedAt: enrollment.completedAt,
          cohortStartsAt: enrollment.cohort?.startsAt ?? null,
          lessons: enrollment.course.lessons,
          completions: enrollment.lessonProgress,
        }
      : null,
  };
}
