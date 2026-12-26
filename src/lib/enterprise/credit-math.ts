import { applyBps, minusBps, taxFromInclusive } from "@/lib/money";

/**
 * Credit-pool money math — mirrors retail checkout economics exactly so a
 * pool redemption pays the creator the same paisa amounts as an equivalent
 * à la carte sale (src/actions/checkout.ts):
 *   pool deduction  = gross catalog price (tax-inclusive)
 *   taxable         = gross net of GST (taxFromInclusive)
 *   platform fee    = commissionBps of taxable
 *   seller earnings = taxable − platform fee
 */
export function computeConsumptionEconomics(input: {
  grossMinor: bigint;
  gstRateBps: number;
  commissionBps: number;
}) {
  const { taxableMinor, taxMinor } = taxFromInclusive(input.grossMinor, input.gstRateBps);
  const platformFeeMinor = applyBps(taxableMinor, input.commissionBps);
  const sellerEarningsMinor = minusBps(taxableMinor, input.commissionBps);
  return { taxableMinor, taxMinor, platformFeeMinor, sellerEarningsMinor };
}

/**
 * What a pool may spend in total: the payments captured for it, plus an allowance staff set on
 * purpose. The contract value is only a promise and never spendable.
 */
export function poolFundsMinor(capturedMinor: bigint, allowanceMinor: bigint): bigint {
  return capturedMinor + allowanceMinor;
}

/** `poolFundsMinor` for a licence loaded with its captured payments. */
export function licenseFundsMinor(license: {
  creditAllowanceMinor: bigint;
  payments: Array<{ amountMinor: bigint }>;
}): bigint {
  return poolFundsMinor(
    license.payments.reduce((sum, p) => sum + p.amountMinor, 0n),
    license.creditAllowanceMinor,
  );
}

/** Remaining pool balance; never below zero for display purposes. */
export function poolBalanceMinor(fundsMinor: bigint, consumedMinor: bigint): bigint {
  const balance = fundsMinor - consumedMinor;
  return balance > 0n ? balance : 0n;
}

/** A redemption is affordable only if it fits entirely in the remaining pool. */
export function canAfford(fundsMinor: bigint, consumedMinor: bigint, grossMinor: bigint): boolean {
  return fundsMinor - consumedMinor >= grossMinor;
}
