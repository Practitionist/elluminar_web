import { describe, expect, it } from "vitest";

import { applyBps, formatMoney, minusBps, taxFromInclusive } from "@/lib/money";

describe("applyBps", () => {
  it("computes a percentage of an amount", () => {
    // Illustrative numbers.
    expect(applyBps(100_000n, 1111)).toBe(11_110n);
  });
  it("rounds half-up deterministically", () => {
    // 1 paise × 50% = 0.5 → rounds to 1
    expect(applyBps(1n, 5000)).toBe(1n);
    // 3 paise × 33.33% = 0.9999 → 1
    expect(applyBps(3n, 3333)).toBe(1n);
  });
  it("handles 0 bps", () => {
    expect(applyBps(123456n, 0)).toBe(0n);
  });
});

describe("minusBps", () => {
  it("splits without losing a paisa", () => {
    const gross = 123_457n;
    const fee = applyBps(gross, 1111);
    expect(minusBps(gross, 1111) + fee).toBe(gross);
  });
});

describe("taxFromInclusive", () => {
  it("extracts 18% GST from an inclusive price", () => {
    const { taxableMinor, taxMinor } = taxFromInclusive(118000n, 1800);
    expect(taxableMinor).toBe(100000n);
    expect(taxMinor).toBe(18000n);
  });
  it("never loses paise (taxable + tax = gross)", () => {
    for (const gross of [1n, 99n, 1000_00n, 10000_00n, 123457n]) {
      const { taxableMinor, taxMinor } = taxFromInclusive(gross, 1800);
      expect(taxableMinor + taxMinor).toBe(gross);
    }
  });
  it("handles 0% rate", () => {
    const { taxableMinor, taxMinor } = taxFromInclusive(5000n, 0);
    expect(taxableMinor).toBe(5000n);
    expect(taxMinor).toBe(0n);
  });
});

describe("formatMoney", () => {
  it("formats INR without decimals for whole rupees", () => {
    expect(formatMoney(100000n, "INR")).toMatch(/₹\s?1,000/);
  });
});

describe("rupeesToMinor", () => {
  it("converts whole and two-decimal amounts exactly", async () => {
    const { rupeesToMinor } = await import("@/lib/money");
    expect(rupeesToMinor(0)).toBe(0n);
    expect(rupeesToMinor(999)).toBe(99_900n);
    // 1.15 * 100 is 114.99999999999999 in floating point.
    expect(rupeesToMinor(1.15)).toBe(115n);
    expect(rupeesToMinor(1000.99)).toBe(100_099n);
    expect(rupeesToMinor(1_000_000)).toBe(100_000_000n);
  });

  it("refuses a third decimal instead of rounding someone's money", async () => {
    const { rupeesToMinor, InvalidAmountError } = await import("@/lib/money");
    expect(() => rupeesToMinor(10.005)).toThrow(InvalidAmountError);
    expect(() => rupeesToMinor(0.001)).toThrow(InvalidAmountError);
    expect(() => rupeesToMinor(Number.NaN)).toThrow(InvalidAmountError);
    expect(() => rupeesToMinor(Number.POSITIVE_INFINITY)).toThrow(InvalidAmountError);
  });
});
