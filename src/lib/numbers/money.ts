import "server-only";

import { unstable_cache } from "next/cache";

import { db } from "@/lib/db";
import { CACHE_SECONDS } from "@/lib/numbers/path";
import { periods, periodStart } from "@/lib/numbers/periods";

/** Money of one month in paise, as text: the cache stores JSON, which has no BigInt. */
export type MoneyRow = {
  firstDay: string;
  orders: number;
  ordersMinor: string;
  charges: number;
  chargesMinor: string;
  returnedMinor: string;
};

/**
 * What buyers paid and got back, by Indian month, for the last 12 months. It reads what moved on the cash account of the
 * ledger, so it agrees with the books: every sale debits it once and every refund or lost dispute credits it. A payment
 * that was held and sent back at once was never a sale and is in neither column. Test payments are left out, as in
 * `financialYearTurnoverMinor`.
 */
export async function moneyByMonth(now = new Date()): Promise<MoneyRow[]> {
  const keys = periods("month", now);
  const rows = await db.$queryRaw<MoneyRow[]>`
    SELECT to_char(date_trunc('month', t."posted_at" AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS "firstDay",
      count(DISTINCT p."order_id") FILTER (WHERE t."kind" = 'SALE')::int AS "orders",
      coalesce(sum(e."amount_minor") FILTER (WHERE t."kind" = 'SALE'), 0)::text AS "ordersMinor",
      count(DISTINCT p."id") FILTER (WHERE t."kind" = 'SUBSCRIPTION_SALE')::int AS "charges",
      coalesce(sum(e."amount_minor") FILTER (WHERE t."kind" = 'SUBSCRIPTION_SALE'), 0)::text AS "chargesMinor",
      coalesce(sum(CASE e."direction" WHEN 'CREDIT' THEN e."amount_minor" ELSE -e."amount_minor" END)
        FILTER (WHERE t."kind" IN ('REFUND', 'CHARGEBACK', 'ADJUSTMENT')), 0)::text AS "returnedMinor"
    FROM "ledger_transactions" t
    JOIN "ledger_entries" e ON e."transaction_id" = t."id"
    JOIN "ledger_accounts" a ON a."id" = e."account_id" AND a."owner_kind" = 'PLATFORM' AND a."kind" = 'GATEWAY_CLEARING'
    -- A refund that failed names only its refund.
    LEFT JOIN "refunds" r ON r."id" = t."refund_id"
    JOIN "payments" p ON p."id" = coalesce(t."payment_id", r."payment_id")
    WHERE t."kind" IN ('SALE', 'SUBSCRIPTION_SALE', 'REFUND', 'CHARGEBACK', 'ADJUSTMENT')
      AND t."posted_at" >= ${periodStart(keys[0]!).toISOString()}::timestamptz
      AND t."posted_at" <= ${now.toISOString()}::timestamptz
      AND t."currency" = 'INR'
      AND p."mode" IS DISTINCT FROM 'TEST'
    GROUP BY 1`;
  const byMonth = new Map(rows.map((row) => [row.firstDay, row]));
  return keys.map(
    (firstDay) =>
      byMonth.get(firstDay) ?? { firstDay, orders: 0, ordersMinor: "0", charges: 0, chargesMinor: "0", returnedMinor: "0" },
  );
}

export const cachedMoneyByMonth = unstable_cache(() => moneyByMonth(), ["numbers-money"], { revalidate: CACHE_SECONDS });
