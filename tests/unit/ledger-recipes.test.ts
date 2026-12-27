import { describe, expect, it } from "vitest";

import { gstSplit } from "@/lib/commerce/gst";
import {
  finalizeLines,
  ledgerKeys,
  mentorFeeRecipe,
  payoutRecipe,
  platformChargeRecipe,
  poolRedemptionRecipe,
  refundRecipe,
  saleRecipe,
  splitSale,
  UnbalancedPostingError,
  type LedgerLine,
} from "@/lib/commerce/ledger-recipes";
import { halfRefundMinor } from "@/lib/commerce/project-refund";
import { computeConsumptionEconomics } from "@/lib/enterprise/credit-math";
import { applyBps, minusBps, taxFromInclusive } from "@/lib/money";

const total = (lines: LedgerLine[], d: "DEBIT" | "CREDIT") =>
  lines.filter((l) => l.direction === d).reduce((s, l) => s + l.amountMinor, 0n);

function expectBalanced(lines: LedgerLine[]) {
  expect(lines.length).toBeGreaterThanOrEqual(2);
  expect(lines.every((l) => l.amountMinor > 0n)).toBe(true);
  expect(total(lines, "DEBIT")).toBe(total(lines, "CREDIT"));
}

/** An order item snapshot exactly as checkout writes it. */
function soldItem(grossMinor: bigint, commissionBps: number, seller: string | null = "org-1") {
  const { taxableMinor, taxMinor } = taxFromInclusive(grossMinor, 1800);
  return {
    totalMinor: grossMinor,
    taxMinor,
    sellerOrganizationId: seller,
    sellerEarningsMinor: seller ? minusBps(taxableMinor, commissionBps) : null,
    platformFeeMinor: seller ? applyBps(taxableMinor, commissionBps) : null,
  };
}

describe("ledger posting recipes", () => {
  it("a sale balances across odd amounts and commissions, and the fee is the snapshot's", () => {
    for (const gross of [1n, 99n, 99_900n, 123_457n, 5_000_000n]) {
      for (const bps of [0, 1, 1111, 3333, 10000]) {
        const item = soldItem(gross, bps);
        const lines = saleRecipe(item);
        expectBalanced(lines);
        const revenue = lines.find((l) => l.account.kind === "PLATFORM_REVENUE")?.amountMinor ?? 0n;
        expect(revenue).toBe(item.platformFeeMinor);
      }
    }
  });

  it("a platform SKU's sale credits all of the taxable amount to revenue", () => {
    const lines = saleRecipe(soldItem(99_900n, 0, null));
    expectBalanced(lines);
    expect(lines.some((l) => l.account.owner === "ORGANIZATION")).toBe(false);
  });

  it("a refund is the sale reversed, so the item nets to zero on every account", () => {
    const item = soldItem(99_900n, 1111);
    const lines = [...saleRecipe(item), ...refundRecipe(item)];
    const net = new Map<string, bigint>();
    for (const l of lines) {
      const key = JSON.stringify(l.account);
      net.set(
        key,
        (net.get(key) ?? 0n) + (l.direction === "CREDIT" ? l.amountMinor : -l.amountMinor),
      );
    }
    expect([...net.values()].every((v) => v === 0n)).toBe(true);
  });

  it("a half refund and the half that is kept add up to the sale on every account, and neither exceeds it", () => {
    for (const gross of [2n, 3n, 101n, 99_900n, 118_000n, 123_457n]) {
      for (const bps of [0, 1, 1111, 3333, 10000]) {
        for (const seller of ["org-1", null]) {
          const item = soldItem(gross, bps, seller);
          const { returned, kept } = splitSale(item, halfRefundMinor(gross));
          expect(returned.totalMinor + kept.totalMinor).toBe(gross);
          const amounts = (lines: LedgerLine[]) =>
            new Map(lines.map((l) => [JSON.stringify(l.account), l.amountMinor]));
          expect(total(refundRecipe(returned), "DEBIT")).toBe(returned.totalMinor);
          expect(total(refundRecipe(returned), "CREDIT")).toBe(returned.totalMinor);
          const [sold, back, left] = [saleRecipe(item), saleRecipe(returned), saleRecipe(kept)].map(amounts);
          for (const account of new Set([...back!.keys(), ...left!.keys(), ...sold!.keys()])) {
            expect((back!.get(account) ?? 0n) + (left!.get(account) ?? 0n)).toBe(sold!.get(account) ?? 0n);
          }
        }
      }
    }
  });

  it("splits tax and earnings by the share refunded, and a whole refund is the whole sale", () => {
    const item = { totalMinor: 118_001n, taxMinor: 18_001n, sellerOrganizationId: "o", sellerEarningsMinor: 88_889n };
    const { returned } = splitSale(item, 59_001n);
    // 18001 x 59001 / 118001 and 88889 x 50001 / 100000, each rounded down.
    expect(returned).toMatchObject({ taxMinor: 9_000n, sellerEarningsMinor: 44_445n });
    expect(splitSale(item, 118_001n).returned).toEqual(item);
    expect(() => splitSale(item, 118_002n)).toThrow(UnbalancedPostingError);
    expect(() => splitSale(item, 0n)).toThrow(UnbalancedPostingError);
  });

  it("charges, mentor fees, pool redemptions and payouts balance", () => {
    expectBalanced(platformChargeRecipe({ amountMinor: 49_900n, gstRateBps: 1800 }));
    expectBalanced(mentorFeeRecipe({ amountMinor: 4_400n, mentorProfileId: "m" }));
    const { sellerEarningsMinor } = computeConsumptionEconomics({
      grossMinor: 99_900n,
      gstRateBps: 1800,
      commissionBps: 1111,
    });
    expectBalanced(poolRedemptionRecipe({ sellerOrganizationId: "o", sellerEarningsMinor }));
    expectBalanced(
      payoutRecipe({
        account: { owner: "ORGANIZATION", organizationId: "o", kind: "EARNINGS_PAYABLE" },
        amountMinor: 80_000n,
      }),
    );
  });

  it("a mentor fee comes out of platform revenue, never a seller's earnings, and is never zero", () => {
    expect(mentorFeeRecipe({ amountMinor: 4_400n, mentorProfileId: "m" })).toEqual([
      {
        account: { owner: "PLATFORM", kind: "PLATFORM_REVENUE" },
        direction: "DEBIT",
        amountMinor: 4_400n,
      },
      {
        account: { owner: "MENTOR", mentorProfileId: "m", kind: "EARNINGS_PAYABLE" },
        direction: "CREDIT",
        amountMinor: 4_400n,
      },
    ]);
    expect(() => mentorFeeRecipe({ amountMinor: 0n, mentorProfileId: "m" })).toThrow(
      UnbalancedPostingError,
    );
  });

  it("a snapshot that does not add up is refused before it reaches the database", () => {
    expect(() =>
      saleRecipe({
        totalMinor: 100n,
        taxMinor: 18n,
        sellerOrganizationId: "o",
        sellerEarningsMinor: 90n,
      }),
    ).toThrow(UnbalancedPostingError);
    expect(
      finalizeLines([
        {
          account: { owner: "PLATFORM", kind: "GATEWAY_CLEARING" },
          direction: "DEBIT",
          amountMinor: 0n,
        },
      ]),
    ).toEqual([]);
  });

  it("idempotency keys are the natural key of the event", () => {
    expect(ledgerKeys.sale("oi")).toBe("sale:oi");
    expect(ledgerKeys.refund("r")).toBe("refund:r");
    expect(ledgerKeys.mentorFee("review")).toBe("mentor-fee:review");
    expect(ledgerKeys.payout("p")).toBe("payout:p");
    expect(ledgerKeys.subscriptionSale("pay")).toBe("subscription-sale:pay");
    expect(ledgerKeys.licensePayment("pay")).toBe("license-payment:pay");
    expect(ledgerKeys.poolRedemption("c")).toBe("pool-redemption:c");
  });

  it("GST is CGST and SGST within a state and IGST between two", () => {
    expect(gstSplit(15_239n, { supplierStateCode: "29", placeOfSupplyStateCode: "29" })).toEqual({
      cgstMinor: 7_619n,
      sgstMinor: 7_620n,
      igstMinor: 0n,
    });
    expect(gstSplit(100n, { supplierStateCode: "29", placeOfSupplyStateCode: "27" })).toEqual({
      cgstMinor: 0n,
      sgstMinor: 0n,
      igstMinor: 100n,
    });
  });
});

describe("a sale without GST", () => {
  it("posts no tax entry, in the sale, its refund or a platform charge", () => {
    const item = {
      totalMinor: 118_000n,
      taxMinor: 0n,
      sellerOrganizationId: "org",
      sellerEarningsMinor: 100_000n,
    };
    for (const lines of [
      saleRecipe(item),
      refundRecipe(item),
      platformChargeRecipe({ amountMinor: 118_000n, gstRateBps: 0 }),
    ]) {
      expectBalanced(lines);
      expect(lines.map((l) => l.account.kind)).not.toContain("TAX_PAYABLE");
    }
  });
});

describe("a contract payment with income tax deducted", () => {
  it("books the tax apart from the cash, and the whole sum as sold", () => {
    const lines = platformChargeRecipe({
      amountMinor: 90_000n,
      taxDeductedMinor: 10_000n,
      gstRateBps: 0,
    });
    expectBalanced(lines);
    expect(lines.map((l) => [l.account.kind, l.direction, l.amountMinor])).toEqual([
      ["GATEWAY_CLEARING", "DEBIT", 90_000n],
      ["TAX_DEDUCTED", "DEBIT", 10_000n],
      ["PLATFORM_REVENUE", "CREDIT", 100_000n],
    ]);
  });

  it("takes any GST from the whole sum, not from what reached the bank", () => {
    const lines = platformChargeRecipe({
      amountMinor: 108_000n,
      taxDeductedMinor: 10_000n,
      gstRateBps: 1800,
    });
    expectBalanced(lines);
    expect(lines.find((l) => l.account.kind === "TAX_PAYABLE")?.amountMinor).toBe(18_000n);
  });
});
