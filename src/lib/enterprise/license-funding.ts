import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { APPROVED_BUYER } from "@/lib/auth/tenant-access";
import { requireItemsOfContract } from "@/lib/enterprise/contract-items";

type Tx = Prisma.TransactionClient;

/**
 * How much of a contract is settled: the money received, and the income tax the buyer deducted from it and
 * pays to the government for us.
 */
export async function settledOnLicenseMinor(tx: Tx, licenseId: string): Promise<bigint> {
  const sum = await tx.payment.aggregate({
    where: { licenseId, status: "CAPTURED" },
    _sum: { amountMinor: true, taxDeductedMinor: true },
  });
  return (sum._sum.amountMinor ?? 0n) + (sum._sum.taxDeductedMinor ?? 0n);
}

/**
 * Activates a DRAFT licence once the payments captured for it reach the value platform staff
 * confirmed. The value the buyer typed is never enough, and neither is a part payment, and the
 * organization must be approved to buy. Throws when the contract names an item it may not include
 * (`contract-items.ts`). The caller holds the licence's row lock.
 */
export async function activateLicenseIfPaid(tx: Tx, licenseId: string): Promise<boolean> {
  const license = await tx.license.findUniqueOrThrow({
    where: { id: licenseId },
    select: { status: true, confirmedValueMinor: true },
  });
  if (license.status !== "DRAFT" || license.confirmedValueMinor == null) return false;
  if ((await settledOnLicenseMinor(tx, licenseId)) < license.confirmedValueMinor) {
    return false;
  }
  await requireItemsOfContract(tx, licenseId);
  const activated = await tx.license.updateMany({
    where: { id: licenseId, status: "DRAFT", organization: APPROVED_BUYER },
    data: { status: "ACTIVE", activatedAt: new Date() },
  });
  return activated.count === 1;
}
