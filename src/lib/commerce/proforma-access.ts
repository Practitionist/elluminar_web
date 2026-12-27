import "server-only";

import { managedBy } from "@/lib/commerce/invoice-access";
import { db } from "@/lib/db";
import { owedMinor } from "@/lib/enterprise/contract-state";
import { settledMinor } from "@/lib/enterprise/credit-math";

/**
 * A proforma, if this person may read it: platform staff, or an owner or admin of the organization it is for,
 * also while that is suspended: it must be able to pay. With it comes what is left to pay of the contract now. Anyone else gets null, the same as for an id that does not exist.
 */
export async function findReadableProforma(
  proformaId: string,
  reader: { userId: string; isStaff: boolean },
) {
  const found = await db.proforma.findFirst({
    where: {
      id: proformaId,
      ...(reader.isStaff ? {} : { organization: managedBy(reader.userId, ["CLOSED"]) }),
    },
    include: {
      replaces: { select: { number: true } },
      replacedBy: { select: { number: true } },
      orgLicense: {
        select: {
          confirmedValueMinor: true,
          payments: {
            where: { status: "CAPTURED" },
            select: { amountMinor: true, taxDeductedMinor: true },
          },
        },
      },
    },
  });
  if (!found) return null;
  const { orgLicense, ...proforma } = found;
  const settled = settledMinor(orgLicense.payments);
  return { ...proforma, owedMinor: owedMinor({ ...orgLicense, settledMinor: settled }) };
}

export type ProformaDocumentData = NonNullable<Awaited<ReturnType<typeof findReadableProforma>>>;
