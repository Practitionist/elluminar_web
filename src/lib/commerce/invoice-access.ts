import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";

/** Everything the printed document shows, all of it stored when the document was issued. */
export const invoiceDocumentInclude = {
  lines: { orderBy: { position: "asc" } },
  correctsInvoice: { select: { number: true, issuedAt: true } },
} satisfies Prisma.InvoiceInclude;

export type InvoiceDocumentData = Prisma.InvoiceGetPayload<{
  include: typeof invoiceDocumentInclude;
}>;

/**
 * An invoice or credit note, if this person may read it: the buyer, or an owner or admin of the
 * organization that bought. Anyone else gets null, the same as for an id that does not exist.
 */
export function findReadableInvoice(
  invoiceId: string,
  userId: string,
): Promise<InvoiceDocumentData | null> {
  const managedByReader = {
    status: { notIn: ["SUSPENDED", "CLOSED"] },
    memberships: { some: { userId, status: "ACTIVE", role: { in: ["OWNER", "ADMIN"] } } },
  } satisfies Prisma.OrganizationWhereInput;
  return db.invoice.findFirst({
    where: {
      id: invoiceId,
      OR: [
        { order: { userId } },
        { subscription: { userId } },
        { subscription: { organization: managedByReader } },
        { orgLicense: { organization: managedByReader } },
      ],
    },
    include: invoiceDocumentInclude,
  });
}
