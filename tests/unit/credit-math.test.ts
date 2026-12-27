import { describe, expect, it } from "vitest";

import {
  canAfford,
  computeConsumptionEconomics,
  licenseFundsMinor,
  poolBalanceMinor,
} from "@/lib/enterprise/credit-math";

const GST = 1800;

describe("computeConsumptionEconomics", () => {
  it("reconstitutes gross to the paisa (tax + fee + earnings)", () => {
    for (const gross of [100_000n, 1_000_000n, 123457n, 99n, 1n]) {
      const { taxableMinor, taxMinor, platformFeeMinor, sellerEarningsMinor } =
        computeConsumptionEconomics({ grossMinor: gross, gstRateBps: GST, commissionBps: 1111 });
      expect(taxableMinor + taxMinor).toBe(gross);
      expect(platformFeeMinor + sellerEarningsMinor).toBe(taxableMinor);
    }
  });

  it("matches retail checkout economics for the same price", () => {
    // Illustrative amounts and rate, not commercial terms.
    const e = computeConsumptionEconomics({
      grossMinor: 118_000n,
      gstRateBps: GST,
      commissionBps: 1111,
    });
    expect(e.taxableMinor).toBe(100_000n);
    expect(e.taxMinor).toBe(18_000n);
    expect(e.platformFeeMinor).toBe(11_110n);
    expect(e.sellerEarningsMinor).toBe(88_890n);
  });

  it("handles zero commission (platform-owned content)", () => {
    const e = computeConsumptionEconomics({
      grossMinor: 100000n,
      gstRateBps: GST,
      commissionBps: 0,
    });
    expect(e.platformFeeMinor).toBe(0n);
    expect(e.sellerEarningsMinor).toBe(e.taxableMinor);
  });
});

describe("pool balance & affordability", () => {
  it("computes remaining balance and floors at zero", () => {
    expect(poolBalanceMinor(50_000_00n, 20_000_00n)).toBe(30_000_00n);
    expect(poolBalanceMinor(50_000_00n, 60_000_00n)).toBe(0n);
  });

  it("funds are the money received, tax deducted from it and the allowance; the contract value plays no part", () => {
    const pool = {
      contractValueMinor: 9_000_000n,
      creditAllowanceMinor: 500n,
      payments: [
        { amountMinor: 1_000n, taxDeductedMinor: 0n },
        { amountMinor: 200n, taxDeductedMinor: 50n },
      ],
    };
    expect(licenseFundsMinor(pool)).toBe(1_750n);
    expect(licenseFundsMinor({ creditAllowanceMinor: 0n, payments: [] })).toBe(0n);
  });

  it("rejects redemption at the exact over-boundary and allows exact fit", () => {
    expect(canAfford(50_000_00n, 48_000_00n, 2_000_00n)).toBe(true); // exact fit
    expect(canAfford(50_000_00n, 48_000_01n, 2_000_00n)).toBe(false); // 1 paisa short
  });
});
