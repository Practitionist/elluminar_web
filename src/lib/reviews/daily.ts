import "server-only";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import type { NewReminder } from "@/lib/email/outbox";
import { istDayStart } from "@/lib/ist";
import { titleForEmail } from "@/lib/names";
import { REVIEW_REQUEST_AFTER_DAYS, REVIEW_VERSION_DAYS } from "@/lib/reviews/rules";
import {
  outsiderWhere,
  REVIEWED_PRODUCT,
  reviewableEnrollmentWhere,
  reviewableRunWhere,
  type ReviewedProduct,
} from "@/lib/reviews/standing";

const DAY = 86_400_000;

/**
 * The one email that asks for a review, seven days after somebody finished: a course, or the first final marking of a
 * project. It has one day to go out, so it is never asked twice and never late. Nobody is asked who could not write one, who
 * wrote one before, or who finished the same item earlier in another way. `day` is a day of the Indian calendar.
 */
export async function reviewRequests(
  day: number,
  window: { dueAt: Date; usefulUntil: Date },
  only?: { aboutId: string; userId?: string },
): Promise<NewReminder[]> {
  const finished = {
    gte: istDayStart(day - REVIEW_REQUEST_AFTER_DAYS),
    lt: istDayStart(day - REVIEW_REQUEST_AFTER_DAYS + 1),
  };
  const userId = only?.userId;
  const enrolled = {
    courseId: only?.aboutId,
    userId,
    completedAt: finished,
    ...reviewableEnrollmentWhere,
  } satisfies Prisma.EnrollmentWhereInput;
  const marked = {
    projectId: only?.aboutId,
    userId,
    status: { in: ["PASSED", "FAILED"] },
    // The first marking of a run. One after an appeal is no new occasion to ask.
    projectReviews: {
      some: { kind: "MENTOR_FINAL", status: "COMPLETED", supersedesReviewId: null, completedAt: finished },
      none: { appeal: { status: "OPEN" } },
    },
    AND: reviewableRunWhere,
  } satisfies Prisma.ProjectRunWhereInput;

  const [courses, projects] = await Promise.all([
    db.enrollment.findMany({ where: enrolled, distinct: ["courseId"], select: { courseId: true } }),
    db.projectRun.findMany({ where: marked, distinct: ["projectId"], select: { projectId: true } }),
  ]);
  const products = await db.product.findMany({
    where: { id: { in: [...courses.map((c) => c.courseId), ...projects.map((p) => p.projectId)] } },
    select: REVIEWED_PRODUCT,
  });

  const found = await Promise.all(
    products.map(async (product) => {
      const user = {
        ...(await outsiderWhere(product)),
        erasedAt: null,
        banned: false,
        productReviews: { none: { productId: product.id } },
      } satisfies Prisma.UserWhereInput;
      const rows =
        product.type === "COURSE"
          ? await db.enrollment.findMany({
              where: { ...enrolled, courseId: product.id, user },
              select: { userId: true },
            })
          : await db.projectRun.findMany({
              where: { ...marked, projectId: product.id, user },
              select: { userId: true },
            });
      const before = await finishedBefore(product, rows.map((r) => r.userId), finished.gte);
      // Two cohorts finished on one day are one item, so one question.
      const asked = new Set(rows.map((r) => r.userId)).difference(before);
      return [...asked].map((userId) => ({ userId, product }));
    }),
  );
  return found.flat().map(({ product, ...to }) => {
    const title = titleForEmail(product.title);
    return {
      aboutId: product.id,
      aboutAt: window.dueAt,
      ...to,
      ...window,
      subject: `How was “${title}”?`,
      text: [
        `You finished “${title}” a week ago. Would you tell others what it was like? Good or bad, both help them decide.`,
        `Write a review: ${env.NEXT_PUBLIC_APP_URL}/learn/reviews/${product.id}`,
        "We ask only this once. You get nothing for a review, and nothing changes for you if you don't write one.",
      ].join("\n\n"),
    };
  });
}

/** Who of these people finished the same item before, in another cohort or another run. */
async function finishedBefore(product: ReviewedProduct, userIds: string[], day: Date): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const earlier = { userId: { in: userIds }, completedAt: { lt: day } };
  const rows =
    product.type === "COURSE"
      ? await db.enrollment.findMany({ where: { ...earlier, courseId: product.id }, select: { userId: true } })
      : await db.projectRun.findMany({ where: { ...earlier, projectId: product.id }, select: { userId: true } });
  return new Set(rows.map((r) => r.userId));
}

/** Deletes earlier texts, and reviews that their writer deleted, 90 days later. */
export async function purgeReviews(now: Date) {
  const before = { lt: new Date(now.getTime() - REVIEW_VERSION_DAYS * DAY) };
  const versions = await db.productReviewVersion.deleteMany({ where: { replacedAt: before } });
  const reviews = await db.productReview.deleteMany({ where: { status: "DELETED", deletedAt: before } });
  return { reviewVersionsPurged: versions.count, deletedReviewsPurged: reviews.count };
}
