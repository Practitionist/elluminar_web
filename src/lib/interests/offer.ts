import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { getSession } from "@/lib/auth/session";
import { isPublicItem } from "@/lib/catalog-visibility";
import { cohortOnSaleWhere, cohortSeatBlocker, type CohortSeatBlock } from "@/lib/commerce/cohort-seats";
import { OWN_LIST_PRICE } from "@/lib/commerce/list-price";
import { isProjectComingSoon } from "@/lib/commerce/project-availability";
import { countSeatsTaken, hasOpenCohortOrder } from "@/lib/commerce/reservations";
import { db } from "@/lib/db";

/**
 * What a visitor can get of a course or project now, and so what somebody can wait for: an item with nothing to get, or a
 * full cohort. The page, the action and the job ask the same questions.
 */

const offerSelect = (now: Date) => ({
  id: true,
  type: true,
  title: true,
  slug: true,
  status: true,
  visibility: true,
  organization: { select: { slug: true, status: true, sellStatus: true } },
  prices: { where: { ...OWN_LIST_PRICE, mentorLevel: null }, select: { id: true } },
  course: {
    select: {
      selfPacedEnabled: true,
      cohorts: {
        where: cohortOnSaleWhere(now),
        select: {
          id: true,
          name: true,
          prices: { where: { active: true, currency: "INR", region: null }, select: { id: true } },
        },
      },
    },
  },
  project: { select: { tier: true, defenseRequired: true } },
}) satisfies Prisma.ProductSelect;
export type Offer = Prisma.ProductGetPayload<{ select: ReturnType<typeof offerSelect> }>;

/** A course or project whose page anyone can open, or null. */
export async function findOffer(productId: string, now = new Date()): Promise<Offer | null> {
  const offer = await db.product.findFirst({
    where: { id: productId, type: { in: ["COURSE", "PROJECT"] }, status: "PUBLISHED" },
    select: offerSelect(now),
  });
  return offer?.organization && isPublicItem({ ...offer, organization: offer.organization }) ? offer : null;
}

export const offerPath = ({ type, slug, organization }: Offer) =>
  `/${type === "COURSE" ? "courses" : "projects"}/${organization!.slug}/${slug}`;

/** Why a seat can't be had now, or null when one is free. Seats in an open checkout count as taken. */
export async function seatBlocker(cohortId: string, now = new Date()): Promise<CohortSeatBlock> {
  const cohort = await db.cohort.findUnique({
    where: { id: cohortId },
    select: { status: true, capacity: true, startsAt: true, enrollmentClosesAt: true },
  });
  return cohort
    ? cohortSeatBlocker({ ...cohort, taken: await countSeatsTaken(db, cohortId), now })
    : "not-open";
}

/**
 * The free seats of each cohort that has a limit, as this visitor finds them: a seat in somebody's open checkout is taken, and
 * one in their own is not.
 */
export async function seatsLeft(
  cohorts: Array<{ id: string; capacity: number | null }>,
): Promise<Map<string, number>> {
  const limited = cohorts.flatMap(({ id, capacity }) => (capacity === null ? [] : [{ id, capacity }]));
  if (limited.length === 0) return new Map();
  const userId = (await getSession())?.user.id;
  return new Map(
    await Promise.all(
      limited.map(async ({ id, capacity }) => {
        const mine = userId !== undefined && (await hasOpenCohortOrder(db, id, userId)) ? 1 : 0;
        return [id, Math.max(0, capacity - (await countSeatsTaken(db, id)) + mine)] as const;
      }),
    ),
  );
}

/** Whether something of the item can be had now: the course at one's own pace or a seat in any cohort, or the project. */
export async function isOpen(offer: Offer, now = new Date()): Promise<boolean> {
  if (offer.project) return !isProjectComingSoon(offer.project) && offer.prices.length > 0;
  if (!offer.course) return false;
  if (offer.course.selfPacedEnabled && offer.prices.length > 0) return true;
  for (const cohort of offer.course.cohorts) {
    if (cohort.prices.length > 0 && (await seatBlocker(cohort.id, now)) === null) return true;
  }
  return false;
}

/** The cohort of this item with this id, while it can be joined. Any other id is not there. */
export const cohortOf = (offer: Offer, cohortId: string) =>
  offer.course?.cohorts.find((c) => c.id === cohortId && c.prices.length > 0) ?? null;
