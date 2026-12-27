import "server-only";

import { createHmac } from "node:crypto";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { istDay, istDayStart } from "@/lib/ist";
import { HELD_ADDRESSES_MAX, HOLD_ADDRESS_DAYS } from "@/lib/portfolio/rules";

/**
 * Addresses that somebody gave up. Nothing redirects from one: it answers like an address that never was. Its last owner can
 * take it back; everyone else waits (`HOLD_ADDRESS_DAYS`).
 */

/**
 * An address is often a name, so only this is stored: it can be compared with an address and not read. Signed with the
 * application's secret for this purpose alone; with another secret, what waits is free.
 */
export const addressHash = (slug: string) =>
  createHmac("sha256", env.BETTER_AUTH_SECRET).update(`portfolio-address:${slug}`).digest("base64url");

/** To the end of the day, so that the time does not say whose erasure it came from. */
const heldUntil = (now: Date) => istDayStart(istDay(now) + HOLD_ADDRESS_DAYS + 1);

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
  const held = { addressHash: addressHash(slug) };
  await tx.portfolioHeldAddress.deleteMany({
    where: { ...held, OR: [{ userId }, { heldUntil: { lte: now } }] },
  });
  return (await tx.portfolioHeldAddress.count({ where: held })) === 0;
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
    data: { addressHash: addressHash(slug), userId, heldUntil: heldUntil(now) },
  });
  return true;
}

/** Whether others could ever open the page at its address. */
export const wasOpen = (portfolio: { sharedAt: Date | null; visibility: string }) =>
  portfolio.sharedAt !== null || portfolio.visibility !== "PRIVATE";

/** An erasure: the page goes with its links and choices, and its addresses wait on without a link to anybody. */
export async function erasePortfolio(tx: Prisma.TransactionClient, userId: string, now: Date) {
  const portfolio = await tx.portfolioProfile.findUnique({ where: { userId } });
  await tx.portfolioHeldAddress.updateMany({ where: { userId }, data: { userId: null } });
  if (!portfolio) return;
  await tx.portfolioProfile.delete({ where: { userId } });
  if (wasOpen(portfolio)) {
    await tx.portfolioHeldAddress.create({
      data: { addressHash: addressHash(portfolio.slug), userId: null, heldUntil: heldUntil(now) },
    });
  }
}

export async function purgeHeldAddresses(now: Date): Promise<number> {
  const { count } = await db.portfolioHeldAddress.deleteMany({ where: { heldUntil: { lte: now } } });
  return count;
}
