import "server-only";

import { db } from "@/lib/db";

/**
 * No live session has Fermion as its provider: the value left the database (issue #113, decision 0011). This file
 * goes with the rest of the module when the video work replaces it (issue #45).
 */
export async function getLiveSessionEmbedData(liveSessionId: string) {
  const session = await db.liveSession.findUniqueOrThrow({ where: { id: liveSessionId } });
  return { kind: "external" as const, joinUrl: session.joinUrl };
}
