import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { OrgStatus } from "@/generated/prisma/enums";
import { rolesWith } from "@/lib/auth/permissions";
import { db } from "@/lib/db";

/** Everything the printed document shows, all of it stored when the document was issued. */
export const invoiceDocumentInclude = {
  lines: { orderBy: { position: "asc" } },
  correctsInvoice: { select: { number: true, issuedAt: true } },
} satisfies Prisma.InvoiceInclude;

export type InvoiceDocumentData = Prisma.InvoiceGetPayload<{
  include: typeof invoiceDocumentInclude;
}>;

/** Organizations whose papers this person may read: an owner or admin, while it is in none of these states. */
export const managedBy = (userId: string, except: OrgStatus[] = ["SUSPENDED", "CLOSED"]) =>
  ({
    status: { notIn: except },
    memberships: { some: { userId, status: "ACTIVE", role: { in: rolesWith("billing.view") } } },
  }) satisfies Prisma.OrganizationWhereInput;

/**
 * An invoice or credit note, if this person may read it: the buyer, or an owner or admin of the
 * organization that bought. Anyone else gets null, the same as for an id that does not exist.
 */
export function findReadableInvoice(
  invoiceId: string,
  userId: string,
): Promise<InvoiceDocumentData | null> {
  const managedByReader = managedBy(userId);
  return db.invoice.findFirst({
    where: {
      id: invoiceId,
      OR: [
        { order: { userId } },
        { subscription: { userId } },
        { subscription: { organization: managedByReader } },
        { license: { organization: managedByReader } },
      ],
    },
    include: invoiceDocumentInclude,
  });
}
