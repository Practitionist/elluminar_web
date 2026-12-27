import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { PUBLIC_REVIEW, toPublicReviews } from "@/lib/reviews/public";
import { shownReviewWhere } from "@/lib/reviews/standing";

const DAY = 86_400_000;
const SHOWN = 50;
/** So many reviews with the same stars on one item in a day, from accounts this young, are worth a look. */
const SURGE = { reviews: 5, accountDays: 14 };

const STAFF_REVIEW = {
  ...PUBLIC_REVIEW,
  takenDownReason: true,
  takenDownAt: true,
  product: {
    select: { id: true, type: true, title: true, organization: { select: { displayName: true } } },
  },
  reports: { where: { handledAt: null }, select: { reason: true }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.ProductReviewSelect;

async function load(args: Pick<Prisma.ProductReviewFindManyArgs, "where" | "orderBy">) {
  const rows = await db.productReview.findMany({ ...args, take: SHOWN, select: STAFF_REVIEW });
  const shown = await toPublicReviews(rows);
  return rows.map((row, i) => ({
    review: shown[i]!,
    seen: row.updatedAt,
    title: row.product.title,
    studio: row.product.organization?.displayName ?? "",
    takenDown:
      row.takenDownReason && row.takenDownAt ? { reason: row.takenDownReason, at: row.takenDownAt } : null,
    /** One entry for each reason, with how often it was given. */
    reports: [...Map.groupBy(row.reports, (r) => r.reason)].map(([reason, all]) => ({
      reason,
      times: all.length,
    })),
  }));
}
export type StaffReview = Awaited<ReturnType<typeof load>>[number];

/** What staff look at: reviews that wait, reported ones, and what they took down in the last 90 days. */
export async function loadStaffReviews(now = new Date()) {
  const [held, reported, takenDown, groups] = await Promise.all([
    load({ where: { status: "HELD" }, orderBy: { updatedAt: "asc" } }),
    load({
      where: { status: "PUBLISHED", reports: { some: { handledAt: null } } },
      orderBy: { updatedAt: "asc" },
    }),
    load({
      where: { status: "TAKEN_DOWN", takenDownAt: { gt: new Date(now.getTime() - 90 * DAY) } },
      orderBy: { takenDownAt: "desc" },
    }),
    // Any number of stars: friends give five and rivals one. Nothing is held back for it.
    db.productReview.groupBy({
      by: ["productId", "stars"],
      where: {
        status: { not: "DELETED" },
        createdAt: { gt: new Date(now.getTime() - DAY) },
        user: { createdAt: { gt: new Date(now.getTime() - SURGE.accountDays * DAY) } },
      },
      _count: { _all: true },
    }),
  ]);
  const many = groups.filter((g) => g._count._all >= SURGE.reviews);
  const titles = await db.product.findMany({
    where: { id: { in: many.map((g) => g.productId) } },
    select: { id: true, title: true },
  });
  return {
    held,
    reported,
    takenDown,
    surges: many.map((g) => ({
      productId: g.productId,
      title: titles.find((t) => t.id === g.productId)?.title ?? "",
      stars: g.stars,
      reviews: g._count._all,
    })),
  };
}

/** The reviews of a studio's courses and projects that everyone sees, the unanswered ones first. */
export async function loadStudioReviews(organizationId: string) {
  const products = await db.product.findMany({
    where: { organizationId, reviews: { some: { status: "PUBLISHED" } } },
    select: { id: true, organizationId: true, title: true },
  });
  if (products.length === 0) return [];
  const rows = await db.productReview.findMany({
    where: { OR: products.map(shownReviewWhere) },
    orderBy: [{ answeredAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }],
    take: 100,
    select: PUBLIC_REVIEW,
  });
  const reviews = await toPublicReviews(rows);
  return rows.map((row, i) => ({
    review: reviews[i]!,
    seen: row.updatedAt,
    title: products.find((p) => p.id === row.product.id)!.title,
  }));
}
