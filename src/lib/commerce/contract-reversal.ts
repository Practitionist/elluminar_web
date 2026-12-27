import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { issueCreditNote } from "@/lib/commerce/invoices";
import { postedPlatformLines, postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, reverseLines } from "@/lib/commerce/ledger-recipes";
import { lockContract } from "@/lib/commerce/proformas";
import { startedEarly } from "@/lib/enterprise/contract-state";
import { formatIstDate } from "@/lib/ist";
import { ActionError } from "@/lib/safe-action";

type Tx = Prisma.TransactionClient;

/** What taking the payment back did to the contract. */
export type ReversalOutcome =
  /** Nobody had started, so it waits for its payment again. */
  | "WAITS_FOR_PAYMENT"
  /** People had started. They keep going, and the money is owed as after an early start. */
  | "OWED"
  | "UNCHANGED";

/**
 * Takes back a contract payment that staff recorded by mistake, once: the entries posted for it in the opposite
 * directions, a credit note for its invoice, and the contract as its remaining payments leave it. No money moves,
 * so it is no refund. The caller writes the audit row.
 */
export async function reverseContractPayment(
  tx: Tx,
  input: { paymentId: string; reason: string; staffUserId: string },
  now = new Date(),
) {
  const found = await tx.payment.findFirst({
    where: { id: input.paymentId, provider: "MANUAL", orgLicenseId: { not: null } },
    select: { orgLicenseId: true, providerPaymentRef: true },
  });
  if (!found?.orgLicenseId) throw new ActionError("Contract payment not found.");
  const { organizationId } = await lockContract(tx, found.orgLicenseId);
  const [payment] = await tx.payment.updateManyAndReturn({
    where: { id: input.paymentId, status: "CAPTURED" },
    data: {
      status: "REVERSED",
      reversedAt: now,
      reversedById: input.staffUserId,
      reversalReason: input.reason,
      // The reference is unique, and the real transfer may still have to be recorded with it.
      providerPaymentRef: `${found.providerPaymentRef} (taken back ${input.paymentId.slice(-8)})`,
    },
  });
  if (!payment) throw new ActionError("This payment was already taken back.");

  await postLedgerTransaction(tx, {
    kind: "CONTRACT_PAYMENT_REVERSAL",
    idempotencyKey: ledgerKeys.licensePaymentReversed(payment.id),
    currency: payment.currency,
    // What was posted then, not what today's GST rate would post.
    lines: reverseLines(await postedPlatformLines(tx, ledgerKeys.licensePayment(payment.id))),
    paymentId: payment.id,
    createdById: input.staffUserId,
    memo: "Contract payment recorded by mistake",
  });
  await issueCreditNote(tx, {
    original: { paymentId: payment.id },
    paymentId: payment.id,
    cause: { isReversal: true },
    currency: payment.currency,
  });

  return {
    licenseId: found.orgLicenseId,
    organizationId,
    amountMinor: payment.amountMinor,
    outcome: await restateContract(tx, found.orgLicenseId, now),
  };
}

/** A contract that was running because it was paid, and is not paid any more. The caller holds its lock. */
async function restateContract(tx: Tx, licenseId: string, now: Date): Promise<ReversalOutcome> {
  const contract = await lockContract(tx, licenseId);
  const paidOnly = contract.confirmedValueMinor !== null && !startedEarly(contract);
  const ran = contract.status === "ACTIVE" || contract.status === "EXPIRED";
  if (!paidOnly || !ran || contract.owedMinor === 0n) return "UNCHANGED";

  const [seats, redeemed, grants, runs] = await Promise.all([
    tx.licenseSeat.count({ where: { licenseId, activatedAt: { not: null } } }),
    tx.licenseConsumption.count({ where: { licenseId } }),
    tx.enrollmentGrant.count({ where: { orgLicenseId: licenseId } }),
    tx.projectInstance.count({ where: { orgLicenseId: licenseId } }),
  ]);
  const used = seats + redeemed + grants + runs > 0;
  if (!used && contract.status === "EXPIRED") return "UNCHANGED";
  const restated = await tx.orgLicense.updateMany({
    where: { id: licenseId, status: contract.status },
    data: used
      ? {
          activationOverrideReason: `A payment recorded by mistake was taken back on ${formatIstDate(now)}, after people had started.`,
        }
      : { status: "DRAFT", activatedAt: null },
  });
  if (restated.count !== 1)
    throw new ActionError("The contract changed meanwhile. Reload and retry.");
  return used ? "OWED" : "WAITS_FOR_PAYMENT";
}
