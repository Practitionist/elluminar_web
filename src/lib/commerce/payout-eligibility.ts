import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { HOLDING_DISPUTE_SQL } from "@/lib/commerce/dispute-hold";
import { ledgerAccountBalances } from "@/lib/commerce/ledger";

/**
 * A seller is paid for a sale once it is this many days old, the time UPI customers have to dispute it.
 * Mentor fees do not wait and are never held.
 */
export const SELLER_PAYOUT_WAIT_DAYS = 45;

const DAY_MS = 86_400_000;

export type PayoutPosition = {
  /** What the ledger says is owed. Negative when a sale that was already paid out came back. */
  balanceMinor: bigint;
  /** What may be paid today. */
  eligibleMinor: bigint;
  /** Owed, but not yet: too new, disputed, or being refunded. */
  waitingMinor: bigint;
  /**
   * The most that can be recorded for a transfer that has already left the bank. It can take the balance
   * below zero: a sale may be reversed between the transfer and its recording, and leaving the transfer
   * out would let the seller be paid that money again.
   */
  alreadySentMaxMinor: bigint;
};

/**
 * Splits a balance by the sales that must wait. Money is not earmarked, so a waiting sale that was
 * already paid out is kept back from the seller's other earnings. `reversedMinor` is what refunds and
 * disputes took back since the last recorded payout, from sales that could have been in a transfer.
 */
export function payoutPosition(
  balanceMinor: bigint,
  heldMinor: bigint,
  reversedMinor = 0n,
): PayoutPosition {
  const owed = balanceMinor > 0n ? balanceMinor : 0n;
  const eligibleMinor = owed > heldMinor ? owed - heldMinor : 0n;
  const sentMax = balanceMinor + (reversedMinor > 0n ? reversedMinor : 0n);
  return {
    balanceMinor,
    eligibleMinor,
    waitingMinor: owed - eligibleMinor,
    alreadySentMaxMinor: sentMax > 0n ? sentMax : 0n,
  };
}

/**
 * Payout positions of earnings accounts. Reversed sales have left the balance already, and a sale
 * restored after a failed refund keeps its original age. Where it guards a payout, call it under the
 * account's row lock.
 */
export async function payoutPositions(
  tx: Pick<Prisma.TransactionClient, "ledgerEntry" | "$queryRaw">,
  accountIds: string[],
  now: Date,
): Promise<Map<string, PayoutPosition>> {
  if (accountIds.length === 0) return new Map();
  const soldBy = new Date(now.getTime() - SELLER_PAYOUT_WAIT_DAYS * DAY_MS);
  const held = await tx.$queryRaw<Array<{ accountId: string; heldMinor: bigint }>>`
    WITH sales AS (
      SELECT e."account_id", t."order_item_id", min(t."posted_at") AS sold_at,
             sum(CASE e."direction" WHEN 'CREDIT' THEN e."amount_minor" ELSE -e."amount_minor" END) AS owed
      FROM "ledger_entries" e
      JOIN "ledger_transactions" t ON t."id" = e."transaction_id"
      JOIN "ledger_accounts" a ON a."id" = e."account_id"
      WHERE e."account_id" = ANY(${accountIds}::uuid[]) AND a."owner_kind" = 'ORGANIZATION'
        AND (t."order_item_id" IS NOT NULL OR t."kind" = 'SALE')
      -- A credit-pool redemption names no order item, so it is a sale of its own.
      GROUP BY e."account_id", t."order_item_id", CASE WHEN t."order_item_id" IS NULL THEN t."id" END
    )
    SELECT s."account_id"::text AS "accountId", sum(s.owed)::bigint AS "heldMinor"
    FROM sales s
    WHERE s.owed > 0 AND (
      s.sold_at > ${soldBy}::timestamptz
      OR EXISTS (
        SELECT 1 FROM "refunds" r
        WHERE r."order_item_id" = s."order_item_id"
          AND (r."status" IN ('REQUESTED', 'APPROVED', 'PROCESSING')
               OR (r."status" = 'FAILED' AND r."failure_closed_at" IS NULL))
      )
      OR EXISTS (
        SELECT 1 FROM "order_items" i
        JOIN "payments" p ON p."order_id" = i."order_id"
        JOIN "payment_disputes" d ON d."payment_id" = p."id"
        WHERE i."id" = s."order_item_id" AND ${HOLDING_DISPUTE_SQL}
      )
    )
    GROUP BY s."account_id"
  `;
  // Only sales old enough to be paid out when they were reversed. A refund that failed later gives back.
  const reversed = await tx.$queryRaw<Array<{ accountId: string; reversedMinor: bigint }>>`
    SELECT e."account_id"::text AS "accountId",
           sum(CASE e."direction" WHEN 'DEBIT' THEN e."amount_minor" ELSE -e."amount_minor" END)::bigint AS "reversedMinor"
    FROM "ledger_entries" e
    JOIN "ledger_transactions" t ON t."id" = e."transaction_id"
    JOIN "ledger_transactions" sale ON sale."order_item_id" = t."order_item_id" AND sale."kind" = 'SALE'
    WHERE e."account_id" = ANY(${accountIds}::uuid[])
      AND (t."kind" IN ('REFUND', 'CHARGEBACK') OR (t."kind" = 'ADJUSTMENT' AND t."refund_id" IS NOT NULL))
      AND sale."posted_at" <= t."posted_at" - make_interval(days => ${SELLER_PAYOUT_WAIT_DAYS}::int)
      AND NOT EXISTS (
        SELECT 1 FROM "ledger_entries" pe
        JOIN "ledger_transactions" payout ON payout."id" = pe."transaction_id"
        WHERE pe."account_id" = e."account_id" AND payout."kind" = 'PAYOUT' AND payout."posted_at" >= t."posted_at"
      )
    GROUP BY e."account_id"
  `;
  const heldBy = new Map(held.map((row) => [row.accountId, row.heldMinor]));
  const reversedBy = new Map(reversed.map((row) => [row.accountId, row.reversedMinor]));
  const balances = await ledgerAccountBalances(tx, accountIds);
  return new Map(
    [...balances].map(([id, balance]) => [
      id,
      payoutPosition(balance, heldBy.get(id) ?? 0n, reversedBy.get(id)),
    ]),
  );
}
