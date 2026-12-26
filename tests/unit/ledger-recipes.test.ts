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
  UnbalancedPostingError,
  type LedgerLine,
} from "@/lib/commerce/ledger-recipes";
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
