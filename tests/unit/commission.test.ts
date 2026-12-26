import { describe, expect, it } from "vitest";

import { sellerCommissionBps } from "@/lib/commerce/commission";
import { poolRedemptionRecipe, refundRecipe, saleRecipe } from "@/lib/commerce/ledger-recipes";
import { minusBps, taxFromInclusive } from "@/lib/money";

/** The platform's own organization keeps the whole sale. Figures are invented. */

describe("sellerCommissionBps", () => {
  it("is all of the sale for the platform's own organization, whatever is stored on it", () => {
    for (const commissionBps of [0, 1111, null]) {
      expect(sellerCommissionBps({ isPlatform: true, commissionBps })).toBe(10_000);
      expect(sellerCommissionBps({ isPlatform: false, commissionBps })).toBe(commissionBps);
    }
  });

  it.each([1800, 0])("a sale books tax and revenue and owes no seller (GST %i)", (gst) => {
    for (const totalMinor of [1n, 99n, 118_000n, 123_457n]) {
      const { taxableMinor, taxMinor } = taxFromInclusive(totalMinor, gst);
      const commission = sellerCommissionBps({ isPlatform: true, commissionBps: 0 })!;
      const item = {
        totalMinor,
        taxMinor,
        sellerOrganizationId: "platform-org",
        sellerEarningsMinor: minusBps(taxableMinor, commission),
      };
      const byAccount = Object.fromEntries(
        saleRecipe(item).map((l) => [l.account.kind, l.amountMinor]),
      );
      expect(byAccount).toEqual({
        GATEWAY_CLEARING: totalMinor,
        ...(taxMinor > 0n ? { TAX_PAYABLE: taxMinor } : {}),
        PLATFORM_REVENUE: taxableMinor,
      });
      expect(refundRecipe(item).some((l) => l.account.owner === "ORGANIZATION")).toBe(false);
    }
  });

  it("a credit-pool redemption moves nothing: the licence payment was revenue already", () => {
    expect(
      poolRedemptionRecipe({ sellerOrganizationId: "platform-org", sellerEarningsMinor: 0n }),
    ).toEqual([]);
  });
});
