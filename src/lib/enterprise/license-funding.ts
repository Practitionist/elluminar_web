import "server-only";

import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

/**
 * How much of a contract is settled: the money received, and the income tax the buyer deducted from it and
 * pays to the government for us.
 */
export async function settledOnLicenseMinor(tx: Tx, orgLicenseId: string): Promise<bigint> {
  const sum = await tx.payment.aggregate({
    where: { orgLicenseId, status: "CAPTURED" },
    _sum: { amountMinor: true, taxDeductedMinor: true },
  });
  return (sum._sum.amountMinor ?? 0n) + (sum._sum.taxDeductedMinor ?? 0n);
}

/**
 * Activates a DRAFT licence once the payments captured for it reach the value platform staff
 * confirmed. The value the buyer typed is never enough, and neither is a part payment, and the
 * organization must be approved. The caller holds the licence's row lock.
 */
export async function activateLicenseIfPaid(tx: Tx, orgLicenseId: string): Promise<boolean> {
  const license = await tx.orgLicense.findUniqueOrThrow({
    where: { id: orgLicenseId },
    select: { status: true, confirmedValueMinor: true },
  });
  if (license.status !== "DRAFT" || license.confirmedValueMinor == null) return false;
  if ((await settledOnLicenseMinor(tx, orgLicenseId)) < license.confirmedValueMinor) {
    return false;
  }
  const activated = await tx.orgLicense.updateMany({
    where: { id: orgLicenseId, status: "DRAFT", organization: { status: "APPROVED" } },
    data: { status: "ACTIVE", activatedAt: new Date() },
  });
  return activated.count === 1;
}
