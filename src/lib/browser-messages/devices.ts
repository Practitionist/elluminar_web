import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { deriveDeviceLabel } from "@/lib/auth/device-label";
import type { PushTarget } from "@/lib/browser-messages/push";
import { db } from "@/lib/db";

/** The only writer of `BrowserSubscription`: in which browsers a person allowed messages. */

/** This browser allows messages for whoever is signed in there now. Whoever was before gets none there any more. */
export async function allowBrowser(owner: { userId: string; sessionId: string }, target: PushTarget): Promise<void> {
  const { endpoint, p256dh, auth } = target;
  await db.$transaction([
    db.browserSubscription.deleteMany({ where: { OR: [{ endpoint }, { sessionId: owner.sessionId }] } }),
    db.browserSubscription.create({ data: { ...owner, endpoint, p256dh, auth } }),
  ]);
}

export type AllowedBrowser = { id: string; label: string; since: Date; isCurrent: boolean };

/** Where a person allowed messages and is still signed in. Neither address nor keys leave the server. */
export async function allowedBrowsers(userId: string, currentSessionId: string): Promise<AllowedBrowser[]> {
  const found = await db.browserSubscription.findMany({
    where: { userId, session: { is: { expiresAt: { gt: new Date() } } } },
    orderBy: { createdAt: "desc" },
    select: { id: true, sessionId: true, createdAt: true, session: { select: { userAgent: true } } },
  });
  return found.map((b) => ({
    id: b.id,
    label: deriveDeviceLabel(b.session.userAgent),
    since: b.createdAt,
    isCurrent: b.sessionId === currentSessionId,
  }));
}

/** False when it is not this person's, or is gone already. */
export async function endBrowser(userId: string, id: string): Promise<boolean> {
  return (await db.browserSubscription.deleteMany({ where: { id, userId } })).count === 1;
}

/** Of somebody whose account is erased. */
export async function forgetBrowsers(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.browserSubscription.deleteMany({ where: { userId } });
}

/** Ends browsers whose sign-in ran out, and all of a banned or erased person. Signing out has deleted its own already. */
export async function endLostBrowsers(now: Date): Promise<number> {
  const { count } = await db.browserSubscription.deleteMany({
    where: {
      OR: [
        { session: { is: { expiresAt: { lte: now } } } },
        { user: { is: { OR: [{ banned: true }, { erasedAt: { not: null } }] } } },
      ],
    },
  });
  return count;
}
