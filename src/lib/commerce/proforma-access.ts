import "server-only";

import { managedBy } from "@/lib/commerce/invoice-access";
import { db } from "@/lib/db";

/**
 * A proforma, if this person may read it: platform staff, or an owner or admin of the organization it is for.
 * Anyone else gets null, the same as for an id that does not exist.
 */
export function findReadableProforma(
  proformaId: string,
  reader: { userId: string; isStaff: boolean },
) {
  return db.proforma.findFirst({
    where: {
      id: proformaId,
      ...(reader.isStaff ? {} : { organization: managedBy(reader.userId) }),
    },
    include: {
      replaces: { select: { number: true } },
      replacedBy: { select: { number: true } },
    },
  });
}

export type ProformaDocumentData = NonNullable<Awaited<ReturnType<typeof findReadableProforma>>>;
