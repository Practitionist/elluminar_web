import "server-only";

import { lowestBefore } from "@/lib/commerce/price-history";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";

/** For each discounted line of a cart, the lowest list price of the last 30 days. */
export async function lowestPricesOfDiscounted(
  lines: Array<{ cartItemId: string; title: string; priceId: string | null; unitAmountMinor: bigint; discountMinor: bigint }>,
  now = new Date(),
) {
  const discounted = lines.filter((l) => l.discountMinor > 0n && l.priceId);
  if (discounted.length === 0) return [];
  const prices = await db.price.findMany({
    where: { id: { in: discounted.map((l) => l.priceId!) } },
    select: { id: true, periods: true },
  });
  return discounted.flatMap(({ cartItemId, title, priceId, unitAmountMinor, discountMinor }) => {
    const lowest = lowestBefore(prices.find((p) => p.id === priceId)?.periods ?? [], now);
    return lowest === null ? [] : [
          {
            cartItemId,
            title,
            amount: formatMoney(lowest),
            /** Whether it may stand struck through beside what the buyer pays. */
            above: lowest > unitAmountMinor - discountMinor,
          },
        ];
  });
}
