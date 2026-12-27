import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { previewPortfolio } from "@/lib/portfolio/public-view";
import { searchTerm } from "@/lib/validation/moderation";

/** Pages of people that staff may look at: what others can open, and what staff hid. One that is private is nobody's business. */
const forStaff = { OR: [{ visibility: { not: "PRIVATE" } }, { hiddenAt: { not: null } }] } satisfies Prisma.PortfolioProfileWhereInput;

const STAFF_PORTFOLIO = {
  id: true,
  userId: true,
  slug: true,
  updatedAt: true,
  hiddenReason: true,
  hiddenAt: true,
  reworkedAt: true,
  user: { select: { name: true } },
} satisfies Prisma.PortfolioProfileSelect;

/** The page behind the address or the link that somebody reported, as others see or saw it. */
export async function findStaffPortfolio(q: string) {
  const slug = searchTerm(q).toLowerCase();
  if (!slug) return null;
  const row = await db.portfolioProfile.findFirst({ where: { slug, ...forStaff }, select: STAFF_PORTFOLIO });
  const page = row && (await previewPortfolio(row.userId));
  return page ? { ...row, page } : null;
}

/** What staff hid. The ones that were changed since come first: their people wait. */
export const loadHiddenPortfolios = () =>
  db.portfolioProfile.findMany({
    where: { hiddenAt: { not: null }, user: { erasedAt: null } },
    orderBy: [{ reworkedAt: { sort: "asc", nulls: "last" } }, { hiddenAt: "desc" }],
    take: 100,
    select: STAFF_PORTFOLIO,
  });
