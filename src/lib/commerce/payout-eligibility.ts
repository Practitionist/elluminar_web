import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { HOLDING_DISPUTE_SQL } from "@/lib/commerce/dispute-hold";

/**
 * A seller is paid for a sale once it is this many days old, the time UPI customers have to dispute it.
 * Mentor fees do not wait and are never held.
 */
export const SELLER_PAYOUT_WAIT_DAYS = 45;

const DAY_MS = 86_400_000;

/** A ledger entry of an earnings account that no paid payout covers. */
export type UnpaidEntry = {
  id: string;
  /** Minus for what is taken back. */
  amountMinor: bigint;
  /** A sale that is too new, disputed or being refunded. What is taken back never waits. */
  waiting: boolean;
  /** The prepared payout that lists it, if any. */
  payoutId: string | null;
};

export type PayoutPosition = {
  /** What the ledger says is owed. Negative when a sale that was already paid out came back. */
  balanceMinor: bigint;
  /** Listed in a payout that is prepared and not paid yet. */
  preparedMinor: bigint;
  /** What the next payout would be. */
  eligibleMinor: bigint;
  /** Owed, but not yet: too new, disputed, or being refunded. */
  waitingMinor: bigint;
};

/** What the next payout lists, and what it comes to. It can be zero or less: then there is none, and all of it waits. */
export function nextPayout(entries: UnpaidEntry[]) {
  const lines = entries.filter((e) => !e.waiting && e.payoutId === null);
  return { lines, amountMinor: sum(lines) };
}

export function payoutPosition(entries: UnpaidEntry[]): PayoutPosition {
  // A paid payout takes out exactly what its lines put in, so what no paid one covers is the balance.
  const balanceMinor = sum(entries);
  const preparedMinor = sum(entries.filter((e) => e.payoutId !== null));
  const eligibleMinor = atLeastZero(nextPayout(entries).amountMinor);
  return {
    balanceMinor,
    preparedMinor,
    eligibleMinor,
    waitingMinor: atLeastZero(balanceMinor - preparedMinor - eligibleMinor),
  };
}

const sum = (entries: UnpaidEntry[]) => entries.reduce((total, e) => total + e.amountMinor, 0n);
const atLeastZero = (minor: bigint) => (minor > 0n ? minor : 0n);

/**
 * The entries of earnings accounts that no paid payout covers, oldest first. A sale that came back in full waits for
 * nothing: it and what took it back cancel out. A sale restored after a failed refund keeps its original age.
 *
 * A payout from before payouts had lines counts as a minus entry of its own, because nobody knows which sales it paid.
 *
 * Where it decides a payout, call it under the account's row lock.
 */
export async function unpaidEntries(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  accountIds: string[],
  now: Date,
): Promise<Map<string, UnpaidEntry[]>> {
  const byAccount = new Map<string, UnpaidEntry[]>(accountIds.map((id) => [id, []]));
  if (accountIds.length === 0) return byAccount;
  const soldBy = new Date(now.getTime() - SELLER_PAYOUT_WAIT_DAYS * DAY_MS);
  const rows = await tx.$queryRaw<Array<UnpaidEntry & { accountId: string }>>`
    WITH sales AS (
      SELECT e."account_id", t."order_item_id", t."pool_redemption_id", min(t."posted_at") AS sold_at,
             sum(CASE e."direction" WHEN 'CREDIT' THEN e."amount_minor" ELSE -e."amount_minor" END) AS owed
      FROM "ledger_entries" e
      JOIN "ledger_transactions" t ON t."id" = e."transaction_id"
      JOIN "ledger_accounts" a ON a."id" = e."account_id"
      WHERE e."account_id" = ANY(${accountIds}::uuid[]) AND a."owner_kind" = 'ORGANIZATION'
        AND (t."order_item_id" IS NOT NULL OR t."kind" = 'POOL_REDEMPTION')
      -- A credit-pool redemption waits like a sale, each on its own: it names no order item.
      GROUP BY e."account_id", t."order_item_id", t."pool_redemption_id"
    ), held AS (
      SELECT s.* FROM sales s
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
    )
    SELECT e."id"::text AS "id", e."account_id"::text AS "accountId", line."payout_id"::text AS "payoutId",
           CASE e."direction" WHEN 'CREDIT' THEN e."amount_minor" ELSE -e."amount_minor" END AS "amountMinor",
           e."direction" = 'CREDIT' AND EXISTS (
             SELECT 1 FROM held h WHERE h."account_id" = e."account_id"
                AND (h."order_item_id" = t."order_item_id" OR h."pool_redemption_id" = t."pool_redemption_id")
           ) AS "waiting"
    FROM "ledger_entries" e
    JOIN "ledger_transactions" t ON t."id" = e."transaction_id"
    LEFT JOIN "payout_items" line ON line."ledger_entry_id" = e."id" AND line."released_at" IS NULL
    LEFT JOIN "payouts" listed ON listed."id" = line."payout_id"
    WHERE e."account_id" = ANY(${accountIds}::uuid[])
      AND (listed."id" IS NULL OR listed."status" <> 'PAID')
      -- What a payout with lines took out is matched by those lines.
      AND NOT (t."kind" = 'PAYOUT' AND EXISTS (SELECT 1 FROM "payout_items" own WHERE own."payout_id" = t."payout_id"))
    ORDER BY t."posted_at", e."id"
  `;
  for (const { accountId, ...entry } of rows) byAccount.get(accountId)!.push(entry);
  return byAccount;
}

/** Payout positions of earnings accounts, for pages. */
export async function payoutPositions(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  accountIds: string[],
  now: Date,
): Promise<Map<string, PayoutPosition>> {
  const entries = await unpaidEntries(tx, accountIds, now);
  return new Map([...entries].map(([id, own]) => [id, payoutPosition(own)]));
}
