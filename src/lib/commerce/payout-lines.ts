import type { Prisma } from "@/generated/prisma/client";
import type { LedgerTransactionKind } from "@/generated/prisma/enums";

/** What an entry of an earnings account is, in the words of the person who is paid. A new kind has to be named here. */
const WORDS: Record<LedgerTransactionKind, string> = {
  SALE: "Sale",
  POOL_REDEMPTION: "Sale",
  REFUND: "Refund",
  CHARGEBACK: "Lost dispute",
  MENTOR_FEE: "Review fee",
  PAYOUT: "Payout",
  ADJUSTMENT: "Adjustment",
  // These never touch an earnings account.
  SUBSCRIPTION_SALE: "Membership",
  CONTRACT_PAYMENT: "Contract",
  CONTRACT_PAYMENT_REVERSAL: "Contract",
};

/**
 * When money that such an entry adds to an earnings account can be paid out. `unpaidEntries` reads it.
 * - AFTER_WAIT: a sale. It waits 45 days, and longer while it is disputed or being refunded.
 * - AT_ONCE: nothing to wait for. One that names an order item still waits with its sale.
 * - NOT_PAYABLE: it never adds to an earnings account. If one does, it stays unpaid until somebody decides here.
 */
export const PAYABLE: Record<LedgerTransactionKind, "AFTER_WAIT" | "AT_ONCE" | "NOT_PAYABLE"> = {
  SALE: "AFTER_WAIT",
  POOL_REDEMPTION: "AFTER_WAIT",
  MENTOR_FEE: "AT_ONCE",
  ADJUSTMENT: "AT_ONCE",
  REFUND: "NOT_PAYABLE",
  CHARGEBACK: "NOT_PAYABLE",
  PAYOUT: "NOT_PAYABLE",
  SUBSCRIPTION_SALE: "NOT_PAYABLE",
  CONTRACT_PAYMENT: "NOT_PAYABLE",
  CONTRACT_PAYMENT_REVERSAL: "NOT_PAYABLE",
};

export const entryWordsSelect = {
  kind: true,
  memo: true,
  refundId: true,
  orderItem: { select: { title: true } },
} satisfies Prisma.LedgerTransactionSelect;

type Entry = Prisma.LedgerTransactionGetPayload<{ select: typeof entryWordsSelect }>;

export function entryInWords({ kind, memo, refundId, orderItem }: Entry) {
  return {
    label: kind === "ADJUSTMENT" && refundId ? "Refund did not go through" : WORDS[kind],
    detail: orderItem?.title ?? memo?.replace(/^Mentor fee: /, "") ?? "",
  };
}

/** A payout with everything it covers, for `PayoutList`. */
export const payoutWithLines = {
  items: {
    orderBy: { ledgerEntryId: "asc" },
    select: {
      id: true,
      amountMinor: true,
      ledgerEntryId: true,
      ledgerEntry: { select: { createdAt: true, transaction: { select: entryWordsSelect } } },
    },
  },
} satisfies Prisma.PayoutInclude;

export type PayoutWithLines = Prisma.PayoutGetPayload<{ include: typeof payoutWithLines }>;

/** The payouts a seller or mentor sees: paid, or on the way. */
export const payeePayouts = {
  where: { status: { in: ["DRAFT", "PAID"] } },
  orderBy: { createdAt: "desc" },
  take: 12,
  include: payoutWithLines,
} satisfies Prisma.PayoutFindManyArgs;
