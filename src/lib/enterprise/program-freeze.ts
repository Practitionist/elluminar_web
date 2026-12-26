import "server-only";

import type { Prisma } from "@/generated/prisma/client";

/**
 * A programme licence buys the items the programme had when it was agreed: every seat gets all of
 * them. Were the list still editable afterwards, an organization could pay for one course and then
 * add the whole marketplace. So the items are frozen while a licence for the programme is ACTIVE, or
 * is a draft whose value staff confirmed (they judged these items) or that has taken money.
 */
export const freezingLicenseWhere = {
  OR: [
    { status: "ACTIVE" },
    { status: "DRAFT", confirmedValueMinor: { not: null } },
    { status: "DRAFT", payments: { some: { status: "CAPTURED" } } },
  ],
} satisfies Prisma.OrgLicenseWhereInput;

export const PROGRAM_FROZEN_MESSAGE =
  "This program is licensed, so its items can't change. Ask us if the agreement has changed.";

/**
 * Whether the programme's items are frozen, read under a share lock on its licence rows. The lock
 * makes an edit and a concurrent confirmation or activation take turns: both update the licence row, so each
 * either waits for the edit to commit or is already visible to the count below.
 */
export async function lockAndCheckProgramFrozen(
  tx: Prisma.TransactionClient,
  organizationId: string,
  programId: string,
): Promise<boolean> {
  await tx.$queryRaw`
    SELECT id FROM org_licenses
    WHERE program_id = ${programId}::uuid AND organization_id = ${organizationId}::uuid
    FOR SHARE`;
  const freezing = await tx.orgLicense.count({
    where: { programId, organizationId, ...freezingLicenseWhere },
  });
  return freezing > 0;
}
