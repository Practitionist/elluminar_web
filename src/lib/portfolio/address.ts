import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { HELD_ADDRESSES_MAX, HOLD_ADDRESS_DAYS } from "@/lib/portfolio/rules";

/**
 * Addresses that somebody gave up. Nothing redirects from one: it answers like an address that never was. Its last owner can
 * take it back; everyone else waits (`HOLD_ADDRESS_DAYS`).
 */

const DAY = 86_400_000;

/**
 * Whether this person may have the address that was just written to their portfolio. Call it after that write: whoever gives an
 * address up holds it in the same transaction, and the unique index on the address makes the next owner wait for that.
 */
export async function claimAddress(
  tx: Prisma.TransactionClient,
  userId: string,
  slug: string,
  now = new Date(),
): Promise<boolean> {
  await tx.portfolioHeldAddress.deleteMany({
    where: { slug, OR: [{ userId }, { heldUntil: { lte: now } }] },
  });
  return (await tx.portfolioHeldAddress.count({ where: { slug } })) === 0;
}

/** Keeps an address that others could open from the next person. False when this person holds too many already. */
export async function holdAddress(
  tx: Prisma.TransactionClient,
  userId: string,
  slug: string,
  now = new Date(),
): Promise<boolean> {
  const held = await tx.portfolioHeldAddress.count({ where: { userId, heldUntil: { gt: now } } });
  if (held >= HELD_ADDRESSES_MAX) return false;
  await tx.portfolioHeldAddress.create({
    data: { slug, userId, heldUntil: new Date(now.getTime() + HOLD_ADDRESS_DAYS * DAY) },
  });
  return true;
}

export async function purgeHeldAddresses(now: Date): Promise<number> {
  const { count } = await db.portfolioHeldAddress.deleteMany({ where: { heldUntil: { lte: now } } });
  return count;
}
