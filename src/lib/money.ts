/**
 * Money helpers. All amounts are BigInt minor units (paise/cents).
 * Safe for display formatting and bps math; never use floats for money.
 */

const CURRENCY_LOCALE: Record<string, string> = {
  INR: "en-IN",
  USD: "en-US",
};

export function formatMoney(amountMinor: bigint, currency = "INR"): string {
  const locale = CURRENCY_LOCALE[currency] ?? "en-IN";
  const major = Number(amountMinor) / 100;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    maximumFractionDigits: major % 1 === 0 ? 0 : 2,
  }).format(major);
}

/** Apply basis points to a minor amount, rounding half-up deterministically. */
export function applyBps(amountMinor: bigint, bps: number): bigint {
  return (amountMinor * BigInt(Math.round(bps)) + 5000n) / 10000n;
}

/** amount − bps(amount) */
export function minusBps(amountMinor: bigint, bps: number): bigint {
  return amountMinor - applyBps(amountMinor, bps);
}

/**
 * Extract the tax component from a TAX-INCLUSIVE amount at rate `rateBps`.
 * taxable = gross × 10000 / (10000 + rate); tax = gross − taxable.
 */
export function taxFromInclusive(
  grossMinor: bigint,
  rateBps: number,
): {
  taxableMinor: bigint;
  taxMinor: bigint;
} {
  const denominator = 10000n + BigInt(Math.round(rateBps));
  const taxableMinor = (grossMinor * 10000n + denominator / 2n) / denominator;
  return { taxableMinor, taxMinor: grossMinor - taxableMinor };
}

/** A rupee amount that is not a whole number of paise (e.g. 10.005). */
export class InvalidAmountError extends Error {
  constructor(readonly rupees: number) {
    super(`${rupees} is not a whole number of paise`);
    this.name = "InvalidAmountError";
  }
}

/**
 * The one conversion from a form's rupee number to minor units. Rounding
 * `x * 100` is exact for any amount with at most two decimals, so the hazard is
 * not the multiplication but silently accepting a third decimal and rounding
 * someone's money. Those inputs are rejected instead.
 */
export function rupeesToMinor(rupees: number): bigint {
  if (!Number.isFinite(rupees)) throw new InvalidAmountError(rupees);
  const minor = Math.round(rupees * 100);
  // Tolerance scales with magnitude: float error on `x * 100` grows with x.
  const drift = Math.abs(minor - rupees * 100);
  if (!Number.isSafeInteger(minor) || drift > Math.max(1e-6, Math.abs(minor) * 1e-12)) {
    throw new InvalidAmountError(rupees);
  }
  return BigInt(minor);
}
