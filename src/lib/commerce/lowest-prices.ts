import "server-only";

import { lowestBefore } from "@/lib/commerce/price-history";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";

/** For each discounted line of a cart, the lowest list price of the last 30 days. */
export async function lowestPricesOfDiscounted(
  lines: Array<{ title: string; priceId: string | null; discountMinor: bigint }>,
  now = new Date(),
) {
  const discounted = lines.filter((l) => l.discountMinor > 0n && l.priceId);
  if (discounted.length === 0) return [];
  const prices = await db.price.findMany({
    where: { id: { in: discounted.map((l) => l.priceId!) } },
    select: { id: true, periods: true },
  });
  return discounted.flatMap(({ title, priceId }) => {
    const lowest = lowestBefore(prices.find((p) => p.id === priceId)?.periods ?? [], now);
    return lowest === null ? [] : [{ title, amount: formatMoney(lowest) }];
  });
}
