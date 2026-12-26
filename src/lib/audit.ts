import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { ActorKind } from "@/generated/prisma/enums";

export type AuditEntry = {
  actorUserId: string;
  /** ADMIN for platform staff acting as staff; USER for a member of the organization. */
  actorKind: ActorKind;
  organizationId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  changes?: Array<{ field: string; before?: string | null; after?: string | null }>;
};

/**
 * Writes one audit row through the caller's transaction client, so the change and its record
 * commit together or not at all. The parameter is a transaction client on purpose: a row written
 * after the commit is lost whenever the process stops in between.
 */
export async function writeAudit(tx: Prisma.TransactionClient, entry: AuditEntry) {
  const { changes, ...data } = entry;
  await tx.auditLog.create({
    data: { ...data, ...(changes?.length ? { changes: { create: changes } } : {}) },
  });
}
