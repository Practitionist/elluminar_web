/**
 * Price resolution for catalog cards.
 *
 * No entity stores price inline — `Course`/`Project`/`SubscriptionPlan` expose
 * `prices Price[]` where money is `amountMinor` (BigInt paise). These helpers run on the SERVER (they touch BigInt) and
 * produce a plain, serializable `PriceDisplay` so client card components never
 * receive a BigInt. Always format via `formatMoney`.
 */

import { priorPrice, type PricePeriodLike } from "@/lib/commerce/price-history";
import { formatMoney } from "@/lib/money";

export type PriceLike = {
  amountMinor: bigint;
  /** What the price was before. Without them no discount is shown. */
  periods?: PricePeriodLike[];
  currency?: string | null;
  mentorLevel?: string | null;
};

/** Pick the active price: prefer a matching mentor level, else the cheapest. */
export function resolveActivePrice<T extends PriceLike>(
  prices: T[] | null | undefined,
  opts?: { mentorLevel?: string },
): T | null {
  if (!prices || prices.length === 0) return null;
  if (opts?.mentorLevel) {
    const match = prices.find((p) => p.mentorLevel === opts.mentorLevel);
    if (match) return match;
  }
  return [...prices].sort((a, b) =>
    a.amountMinor < b.amountMinor ? -1 : a.amountMinor > b.amountMinor ? 1 : 0,
  )[0];
}

/** Says what the struck-through price is. */
export const PRIOR_PRICE_NOTE = "Lowest price in the 30 days before";

export type PriceDisplay = {
  /** Formatted active price, "Free" for a price of zero, or "Not for sale yet" without a price. */
  label: string;
  /** The lowest price of the 30 days before the reduction, struck through. Never without `PRIOR_PRICE_NOTE`. */
  compareLabel?: string;
  isFree: boolean;
};

export function priceDisplay(price: PriceLike | null): PriceDisplay {
  // No price means not for sale, which is not the same as free.
  if (!price) return { label: "Not for sale yet", isFree: false };
  if (price.amountMinor <= 0n) {
    return { label: "Free", isFree: true };
  }
  const currency = price.currency ?? "INR";
  const prior = priorPrice(price.periods ?? []);
  const compareLabel = prior === null ? undefined : formatMoney(prior, currency);
  return {
    label: formatMoney(price.amountMinor, currency),
    compareLabel,
    isFree: false,
  };
}

/** Convenience: resolve + format in one call from a `prices` relation. */
export function displayFromPrices(
  prices: PriceLike[] | null | undefined,
  opts?: { mentorLevel?: string },
): PriceDisplay {
  return priceDisplay(resolveActivePrice(prices, opts));
}
