import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { isUniqueViolationOn } from "@/lib/prisma-error";

/**
 * Upserts the one list price of a target (course, cohort or project at a mentor
 * level) in INR with no region. `prices_one_active_key` allows a single active
 * row per target, so a double-submitted first save makes the second `create`
 * fail with P2002: re-read and update the row the first request created.
 *
 * `match` must identify the target only (ownership is checked by the caller). A caller in a transaction
 * passes it and holds a lock on the target, because a failed insert ends the transaction.
 */
export async function saveListPrice(
  match: Pick<Prisma.PriceWhereInput, "courseId" | "cohortId" | "projectId" | "mentorLevel">,
  create: Omit<Prisma.PriceUncheckedCreateInput, "currency" | "region" | "amountMinor">,
  update: { amountMinor: bigint; compareAtMinor?: bigint | null },
  client: Pick<Prisma.TransactionClient, "price"> = db,
) {
  const where: Prisma.PriceWhereInput = { ...match, currency: "INR", region: null };
  const data = { ...update, active: true };
  for (let attempt = 0; attempt < 2; attempt++) {
    const existing = await client.price.findFirst({ where, select: { id: true } });
    if (existing) {
      await client.price.update({ where: { id: existing.id }, data });
      return;
    }
    try {
      await client.price.create({ data: { ...create, ...data, currency: "INR" } });
      return;
    } catch (err) {
      if (attempt === 0 && isUniqueViolationOn(err, "currency")) continue;
      throw err;
    }
  }
}
