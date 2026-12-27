import { taxFromInclusive } from "@/lib/money";

/**
 * Double-entry posting recipes. Pure: each returns the entries of one ledger transaction, and the
 * database rejects at commit any transaction whose debits and credits differ.
 *
 * GATEWAY_CLEARING is the platform's cash-side asset, and TAX_DEDUCTED the income tax that buyers kept
 * back and paid to the government for us (both debit-normal). TAX_PAYABLE, PLATFORM_REVENUE
 * and every EARNINGS_PAYABLE are credit-normal: their balance is Σ credit − Σ debit.
 */

export type LedgerAccountRef =
  | {
      owner: "PLATFORM";
      kind:
        | "GATEWAY_CLEARING"
        | "PLATFORM_REVENUE"
        | "TAX_PAYABLE"
        | "REFUNDS_PAYABLE"
        | "TAX_DEDUCTED";
    }
  | { owner: "ORGANIZATION"; organizationId: string; kind: "EARNINGS_PAYABLE" }
  | { owner: "MENTOR"; mentorProfileId: string; kind: "EARNINGS_PAYABLE" }
  | { owner: "USER"; userId: string; kind: "CREDIT" };

export type LedgerLine = {
  account: LedgerAccountRef;
  direction: "DEBIT" | "CREDIT";
  amountMinor: bigint;
};

export const ledgerKeys = {
  sale: (orderItemId: string) => `sale:${orderItemId}`,
  refund: (refundId: string) => `refund:${refundId}`,
  refundFailed: (refundId: string) => `refund-failed:${refundId}`,
  /** `saleId` is the order item, or the payment of a subscription charge. */
  disputeLost: (disputeId: string, saleId: string) => `dispute-lost:${disputeId}:${saleId}`,
  mentorFee: (projectReviewId: string) => `mentor-fee:${projectReviewId}`,
  payout: (payoutId: string) => `payout:${payoutId}`,
  subscriptionSale: (paymentId: string) => `subscription-sale:${paymentId}`,
  licensePayment: (paymentId: string) => `license-payment:${paymentId}`,
  licensePaymentReversed: (paymentId: string) => `license-payment-reversed:${paymentId}`,
  poolRedemption: (consumptionId: string) => `pool-redemption:${consumptionId}`,
};

const platform = (kind: Extract<LedgerAccountRef, { owner: "PLATFORM" }>["kind"]) =>
  ({ owner: "PLATFORM", kind }) as const;

const earnings = (
  owner: { organizationId: string } | { mentorProfileId: string },
): LedgerAccountRef =>
  "organizationId" in owner
    ? { owner: "ORGANIZATION", organizationId: owner.organizationId, kind: "EARNINGS_PAYABLE" }
    : { owner: "MENTOR", mentorProfileId: owner.mentorProfileId, kind: "EARNINGS_PAYABLE" };

export class UnbalancedPostingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnbalancedPostingError";
  }
}

/** Drops zero lines and refuses negative or unbalanced ones, so a bad snapshot fails before the commit trigger. */
export function finalizeLines(lines: LedgerLine[]): LedgerLine[] {
  let debit = 0n;
  let credit = 0n;
  const kept: LedgerLine[] = [];
  for (const line of lines) {
    if (line.amountMinor < 0n) throw new UnbalancedPostingError("ledger line amount is negative");
    if (line.amountMinor === 0n) continue;
    if (line.direction === "DEBIT") debit += line.amountMinor;
    else credit += line.amountMinor;
    kept.push(line);
  }
  if (debit !== credit) {
    throw new UnbalancedPostingError(
      `ledger posting is unbalanced: debits ${debit} <> credits ${credit}`,
    );
  }
  return kept;
}

/** The same entries in the opposite directions: how every reversal is posted. */
export function reverseLines(lines: LedgerLine[]): LedgerLine[] {
  return lines.map((l) => ({ ...l, direction: l.direction === "DEBIT" ? "CREDIT" : "DEBIT" }));
}

export type SaleSnapshot = {
  totalMinor: bigint;
  taxMinor: bigint;
  sellerOrganizationId: string | null;
  sellerEarningsMinor: bigint | null;
};

/**
 * One order item paid through the gateway: cash in, any GST owed (no entry when there is none), the
 * seller's earnings owed, and the rest of the taxable amount (the platform fee, or all of it for a platform SKU) as revenue.
 */
export function saleRecipe(item: SaleSnapshot): LedgerLine[] {
  const taxableMinor = item.totalMinor - item.taxMinor;
  const sellerEarningsMinor =
    item.sellerOrganizationId != null ? (item.sellerEarningsMinor ?? 0n) : 0n;
  const lines: LedgerLine[] = [
    { account: platform("GATEWAY_CLEARING"), direction: "DEBIT", amountMinor: item.totalMinor },
    { account: platform("TAX_PAYABLE"), direction: "CREDIT", amountMinor: item.taxMinor },
    {
      account: platform("PLATFORM_REVENUE"),
      direction: "CREDIT",
      amountMinor: taxableMinor - sellerEarningsMinor,
    },
  ];
  if (item.sellerOrganizationId != null) {
    lines.push({
      account: earnings({ organizationId: item.sellerOrganizationId }),
      direction: "CREDIT",
      amountMinor: sellerEarningsMinor,
    });
  }
  return finalizeLines(lines);
}

/**
 * Splits a sale into the part whose money goes back and the part that is kept, so a half refund reverses its
 * share of everything the sale posted. The parts add up to the sale on every account, and neither is ever
 * above it. Tax and the seller's earnings of the returned part round down; the platform bears the odd paisa.
 */
export function splitSale(
  item: SaleSnapshot,
  returnedMinor: bigint,
): { returned: SaleSnapshot; kept: SaleSnapshot } {
  if (returnedMinor <= 0n || returnedMinor > item.totalMinor) {
    throw new UnbalancedPostingError("a refund must be more than nothing and at most the sale");
  }
  const { totalMinor, taxMinor, sellerOrganizationId, sellerEarningsMinor } = item;
  const returnedTax = (taxMinor * returnedMinor) / totalMinor;
  const taxable = totalMinor - taxMinor;
  const returnedEarnings =
    sellerEarningsMinor === null || taxable === 0n
      ? sellerEarningsMinor
      : (sellerEarningsMinor * (returnedMinor - returnedTax)) / taxable;
  return {
    returned: {
      totalMinor: returnedMinor,
      taxMinor: returnedTax,
      sellerOrganizationId,
      sellerEarningsMinor: returnedEarnings,
    },
    kept: {
      totalMinor: totalMinor - returnedMinor,
      taxMinor: taxMinor - returnedTax,
      sellerOrganizationId,
      sellerEarningsMinor:
        sellerEarningsMinor === null ? null : sellerEarningsMinor - (returnedEarnings ?? 0n),
    },
  };
}

/** A sale, or the part of one from `splitSale`, whose money went back to the buyer: posted in reverse. */
export function refundRecipe(item: SaleSnapshot): LedgerLine[] {
  return reverseLines(saleRecipe(item));
}

/**
 * A platform-revenue charge with GST inside the amount: subscription charges and licence payments. Income tax
 * that the buyer deducted is part of what was sold, but it never enters the cash account.
 */
export function platformChargeRecipe(input: {
  amountMinor: bigint;
  taxDeductedMinor?: bigint;
  gstRateBps: number;
}): LedgerLine[] {
  const taxDeductedMinor = input.taxDeductedMinor ?? 0n;
  const { taxableMinor, taxMinor } = taxFromInclusive(
    input.amountMinor + taxDeductedMinor,
    input.gstRateBps,
  );
  return finalizeLines([
    { account: platform("GATEWAY_CLEARING"), direction: "DEBIT", amountMinor: input.amountMinor },
    { account: platform("TAX_DEDUCTED"), direction: "DEBIT", amountMinor: taxDeductedMinor },
    { account: platform("TAX_PAYABLE"), direction: "CREDIT", amountMinor: taxMinor },
    { account: platform("PLATFORM_REVENUE"), direction: "CREDIT", amountMinor: taxableMinor },
  ]);
}

/**
 * One completed review's fee: the platform pays it out of its own revenue into the mentor's
 * earnings. The seller's earnings are never touched.
 */
export function mentorFeeRecipe(input: {
  amountMinor: bigint;
  mentorProfileId: string;
}): LedgerLine[] {
  if (input.amountMinor <= 0n) {
    throw new UnbalancedPostingError("a mentor fee must be a positive amount");
  }
  return finalizeLines([
    {
      account: platform("PLATFORM_REVENUE"),
      direction: "DEBIT",
      amountMinor: input.amountMinor,
    },
    {
      account: earnings({ mentorProfileId: input.mentorProfileId }),
      direction: "CREDIT",
      amountMinor: input.amountMinor,
    },
  ]);
}

/**
 * A credit-pool redemption pays the seller what a retail sale would. The pool's cash and GST were
 * posted when the licence was paid, so the seller's share moves out of platform revenue.
 */
export function poolRedemptionRecipe(input: {
  sellerOrganizationId: string;
  sellerEarningsMinor: bigint;
}): LedgerLine[] {
  return finalizeLines([
    {
      account: platform("PLATFORM_REVENUE"),
      direction: "DEBIT",
      amountMinor: input.sellerEarningsMinor,
    },
    {
      account: earnings({ organizationId: input.sellerOrganizationId }),
      direction: "CREDIT",
      amountMinor: input.sellerEarningsMinor,
    },
  ]);
}

/** Money paid out of an owner's earnings leaves the platform's cash. */
export function payoutRecipe(input: {
  account: Extract<LedgerAccountRef, { kind: "EARNINGS_PAYABLE" }>;
  amountMinor: bigint;
}): LedgerLine[] {
  return finalizeLines([
    { account: input.account, direction: "DEBIT", amountMinor: input.amountMinor },
    { account: platform("GATEWAY_CLEARING"), direction: "CREDIT", amountMinor: input.amountMinor },
  ]);
}

/** Balance of a credit-normal account (payables, revenue, user credit) from its entry sums. */
export function creditNormalBalance(sums: { debitMinor: bigint; creditMinor: bigint }): bigint {
  return sums.creditMinor - sums.debitMinor;
}
