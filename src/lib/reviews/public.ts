import "server-only";

import { revalidatePath } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import { consentedUserIds } from "@/lib/consent";
import { db } from "@/lib/db";
import { averageOf, NAMELESS, shortName, SOURCE_TEXT } from "@/lib/reviews/rules";
import { passedRunWhere, type ReviewedProduct, shownReviewWhere } from "@/lib/reviews/standing";

/** The only reader of reviews for other people: what a page shows of one, and nothing else about its writer. */

/** More than this and only the newest are on the page. */
export const SHOWN_AT_MOST = 100;

const orderItem = { select: { fulfillmentStatus: true, totalMinor: true } } as const;
export const PUBLIC_REVIEW = {
  id: true,
  userId: true,
  source: true,
  stars: true,
  body: true,
  showName: true,
  saysPassed: true,
  answer: true,
  answeredAt: true,
  createdAt: true,
  editedAt: true,
  updatedAt: true,
  product: { select: { id: true, type: true } },
  user: { select: { name: true, banned: true, erasedAt: true } },
  enrollment: { select: { grants: { where: { source: "PURCHASE" }, select: { orderItem } } } },
  projectRun: { select: { orderItem } },
} satisfies Prisma.ProductReviewSelect;
type Row = Prisma.ProductReviewGetPayload<{ select: typeof PUBLIC_REVIEW }>;

export type PublicReview = {
  id: string;
  stars: number;
  body: string;
  /** "Asha M." or "A student". */
  by: string;
  source: string;
  passed: boolean;
  refunded: boolean;
  writtenAt: Date;
  editedAt: Date | null;
  answer: { text: string; at: Date; beforeEdit: boolean } | null;
};

/** The purchase the review rests on was paid back since. */
function wasRefunded(row: Row): boolean {
  if (row.source !== "BOUGHT") return false;
  const items = row.projectRun
    ? [row.projectRun.orderItem]
    : (row.enrollment?.grants.map((g) => g.orderItem) ?? []);
  const paid = items.filter((item) => item && item.totalMinor > 0n);
  return paid.length > 0 && paid.every((item) => item!.fulfillmentStatus === "REFUNDED");
}

export async function toPublicReviews(rows: Row[]): Promise<PublicReview[]> {
  const claims = rows.filter((r) => r.saysPassed);
  const [named, passes] = await Promise.all([
    consentedUserIds(rows.filter((r) => r.showName).map((r) => r.userId), "REVIEW_NAME_PUBLIC"),
    claims.length === 0
      ? []
      : db.projectRun.findMany({
          where: {
            ...passedRunWhere,
            OR: claims.map((r) => ({ userId: r.userId, projectId: r.product.id })),
          },
          select: { userId: true, projectId: true },
        }),
  ]);
  return rows.map((r) => {
    const { user } = r;
    const mayName = r.showName && named.has(r.userId) && !user.banned && !user.erasedAt;
    return {
      id: r.id,
      stars: r.stars,
      body: r.body ?? "",
      by: mayName ? shortName(user.name) : NAMELESS,
      source: SOURCE_TEXT[r.source][r.product.type === "COURSE" ? "COURSE" : "PROJECT"],
      passed: r.saysPassed && passes.some((p) => p.userId === r.userId && p.projectId === r.product.id),
      refunded: wasRefunded(r),
      writtenAt: r.createdAt,
      editedAt: r.editedAt,
      answer:
        r.answer && r.answeredAt
          ? { text: r.answer, at: r.answeredAt, beforeEdit: r.editedAt !== null && r.editedAt > r.answeredAt }
          : null,
    };
  });
}

export type ProductReviews = {
  /** Null below five reviews, and then no number is shown either. */
  rating: { average: number; count: number } | null;
  reviews: PublicReview[];
};

/** What the page of a course or project shows: the newest first, whatever their stars. */
export async function loadProductReviews(
  product: Pick<ReviewedProduct, "id" | "organizationId">,
): Promise<ProductReviews> {
  const where = await shownReviewWhere(product);
  const [totals, rows] = await Promise.all([
    db.productReview.aggregate({ where, _count: true, _sum: { stars: true } }),
    db.productReview.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: SHOWN_AT_MOST,
      select: PUBLIC_REVIEW,
    }),
  ]);
  const average = averageOf({ count: totals._count, sum: totals._sum.stars ?? 0 });
  return {
    rating: average === null ? null : { average, count: totals._count },
    reviews: await toPublicReviews(rows),
  };
}

/** Builds the item's page anew after a review of it changed. */
export function refreshReviews(product: ReviewedProduct) {
  if (!product.organization) return;
  const area = product.type === "COURSE" ? "courses" : "projects";
  revalidatePath(`/${area}/${product.organization.slug}/${product.slug}`);
}
