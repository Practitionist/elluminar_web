import type { Prisma } from "@/generated/prisma/client";
import type { MentorLevel, ProductType } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { isUniqueViolationOn } from "@/lib/prisma-error";

/**
 * The list prices of a product itself. A course's `prices` also hold those of its cohorts, and the price of a seat is
 * never the price of the course: read them through this, or name the cohort.
 */
export const OWN_LIST_PRICE = {
  cohortId: null,
  currency: "INR",
  region: null,
  active: true,
} satisfies Prisma.PriceWhereInput;

/** What a list price is for: a product, one cohort of a course, or a project at a mentor level. */
type PriceTarget = {
  productId: string;
  productType: ProductType;
  cohortId?: string;
  mentorLevel?: MentorLevel | null;
};

/**
 * Upserts the one list price of a target in INR with no region. `prices_one_active_key` allows a single active
 * row per target, so a double-submitted first save makes the second `create`
 * fail with P2002: re-read and update the row the first request created.
 *
 * The caller has checked who owns the target; that a cohort is the course's, the database proves. A caller in a
 * transaction passes it and holds a lock on the target, because a failed insert ends the transaction.
 */
export async function saveListPrice(
  { productType, ...target }: PriceTarget,
  update: { amountMinor: bigint; compareAtMinor?: bigint | null },
  client: Pick<Prisma.TransactionClient, "price"> = db,
) {
  const where = { cohortId: null, mentorLevel: null, ...target, currency: "INR", region: null };
  const data = { ...update, active: true };
  for (let attempt = 0; attempt < 2; attempt++) {
    const existing = await client.price.findFirst({ where, select: { id: true } });
    if (existing) {
      await client.price.update({ where: { id: existing.id }, data });
      return;
    }
    try {
      await client.price.create({ data: { ...where, productType, ...data } });
      return;
    } catch (err) {
      if (attempt === 0 && isUniqueViolationOn(err, "currency")) continue;
      throw err;
    }
  }
}
