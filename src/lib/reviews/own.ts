import "server-only";

import type { ProductReviewStatus } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import {
  findReviewedProduct,
  outsiderWhere,
  REVIEWED_PRODUCT,
  reviewableEnrollmentWhere,
  reviewableRunWhere,
  reviewStanding,
  type ReviewedProduct,
} from "@/lib/reviews/standing";

const STATE: Record<Exclude<ProductReviewStatus, "DELETED">, string> = {
  PUBLISHED: "Everyone can read it",
  HELD: "Our staff read it first",
  TAKEN_DOWN: "Taken down",
};

const isOutsider = async (userId: string, product: ReviewedProduct) =>
  (await db.user.count({ where: { AND: [{ id: userId }, await outsiderWhere(product)] } })) > 0;

/** A person's own reviews, and what they could review and have not. */
export async function ownReviews(userId: string) {
  const reviews = await db.productReview.findMany({
    where: { userId, status: { not: "DELETED" } },
    orderBy: { createdAt: "desc" },
    select: { productId: true, stars: true, status: true, product: { select: REVIEWED_PRODUCT } },
  });
  const [enrollments, runs] = await Promise.all([
    db.enrollment.findMany({ where: { userId, ...reviewableEnrollmentWhere }, select: { courseId: true } }),
    db.projectRun.findMany({ where: { userId, ...reviewableRunWhere }, select: { projectId: true } }),
  ]);
  const ids = new Set([...enrollments.map((e) => e.courseId), ...runs.map((r) => r.projectId)]);
  for (const { productId } of reviews) ids.delete(productId);
  const items = await db.product.findMany({
    where: { id: { in: [...ids] } },
    orderBy: { title: "asc" },
    select: REVIEWED_PRODUCT,
  });
  const [mayStay, mayWrite] = await Promise.all([
    Promise.all(reviews.map((r) => isOutsider(userId, r.product))),
    Promise.all(items.map((item) => isOutsider(userId, item))),
  ]);
  return {
    written: reviews.map(({ productId, stars, status, product }, i) => ({
      productId,
      stars,
      title: product.title,
      state: mayStay[i] ? STATE[status as keyof typeof STATE] : "Not shown: you belong to the team behind it",
    })),
    open: items.filter((_, i) => mayWrite[i]).map(({ id, title }) => ({ id, title })),
  };
}

/** The label of the link to a person's review of this item, or null when they have none and can't write one. */
export async function reviewLinkLabel(userId: string, productId: string): Promise<string | null> {
  const written = await db.productReview.count({
    where: { userId, productId, status: { not: "DELETED" } },
  });
  if (written > 0) return "Your review";
  const product = await findReviewedProduct(productId);
  return product && (await reviewStanding(db, userId, product)).may ? "Write a review" : null;
}
