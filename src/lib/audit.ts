import "server-only";

import { headers } from "next/headers";

import type { Prisma } from "@/generated/prisma/client";
import type { ActorKind } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { clientIp } from "@/lib/request-ip";
import { keptSince } from "@/lib/retention";

export type AuditEntry = {
  actorId: string;
  /** ADMIN for platform staff acting as staff; USER for a member of the organization. */
  actorKind: ActorKind;
  organizationId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  /**
   * Never a name, an email address, a phone number or text somebody typed freely (which can hold
   * any of them): this row cannot be erased later.
   */
  changes?: Array<{ field: string; before?: string | null; after?: string | null }>;
};

/**
 * Writes one audit row through the caller's transaction client, so the change and its record
 * commit together or not at all. The parameter is a transaction client on purpose: a row written
 * after the commit is lost whenever the process stops in between.
 *
 * The caller's address is personal data and the log is permanent, so it goes in
 * `AuditRequestContext`, which `purgeAuditRequestContext` empties. Call this from a request.
 */
export async function writeAudit(tx: Prisma.TransactionClient, entry: AuditEntry) {
  const { changes, ...data } = entry;
  const requestHeaders = await headers();
  const ip = clientIp(requestHeaders);
  const userAgent = requestHeaders.get("user-agent")?.slice(0, 400) ?? null;
  await tx.auditLog.create({
    data: {
      ...data,
      ...(changes?.length ? { changes: { create: changes } } : {}),
      ...(ip || userAgent ? { requestContext: { create: { ip, userAgent } } } : {}),
    },
  });
}

/** Deletes request contexts past their retention. The audit rows themselves stay. */
export async function purgeAuditRequestContext(now = new Date()): Promise<number> {
  const { count } = await db.auditRequestContext.deleteMany({
    where: { createdAt: { lt: keptSince("auditAddresses", now) } },
  });
  return count;
}
