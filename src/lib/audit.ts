import "server-only";

import { headers } from "next/headers";

import type { Prisma } from "@/generated/prisma/client";
import type { ActorKind } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { clientIp } from "@/lib/request-ip";

/**
 * Audit rows for staff decisions. The log is permanent, so nothing personal goes in it: people are
 * named by id, and the caller's address is written to `AuditRequestContext`, which
 * `purgeAuditRequestContext` empties once it is past its retention.
 */

const REQUEST_CONTEXT_RETENTION_DAYS = 90;

export async function recordAudit(
  client: Prisma.TransactionClient,
  entry: {
    actorUserId: string;
    actorKind: ActorKind;
    action: string;
    entityType: string;
    entityId: string;
    organizationId?: string;
    changes?: Array<{ field: string; before?: string | null; after?: string | null }>;
  },
) {
  const { changes, ...row } = entry;
  const requestHeaders = await headers();
  const ip = clientIp(requestHeaders);
  const userAgent = requestHeaders.get("user-agent")?.slice(0, 400) ?? null;
  return client.auditLog.create({
    data: {
      ...row,
      ...(changes?.length ? { changes: { create: changes } } : {}),
      ...(ip || userAgent ? { requestContext: { create: { ip, userAgent } } } : {}),
    },
    select: { id: true },
  });
}

/** Deletes request contexts past their retention. The audit rows themselves stay. */
export async function purgeAuditRequestContext(now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - REQUEST_CONTEXT_RETENTION_DAYS * 86_400_000);
  const { count } = await db.auditRequestContext.deleteMany({
    where: { createdAt: { lt: before } },
  });
  return count;
}
