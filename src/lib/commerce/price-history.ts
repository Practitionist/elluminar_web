/**
 * The lowest price of the last 30 days beside a discount: Consumer Protection (E-Commerce) Rules 2020,
 * rule 4(13), from 1 January 2027 (docs/decisions/0025-consumer-rules-2027.md). `PricePeriod` rows, written
 * by a trigger on `prices`, say what a price was and when.
 */

export type PricePeriodLike = {
  amountMinor: bigint;
  active: boolean;
  reduced: boolean;
  startedAt: Date;
};

const WINDOW_MS = 30 * 86_400_000;

const inOrder = (periods: PricePeriodLike[]) =>
  [...periods].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());

/** The lowest price at which it was on sale in the 30 days before `until`, or null if it was not. */
export function lowestBefore(periods: PricePeriodLike[], until: Date): bigint | null {
  const from = until.getTime() - WINDOW_MS;
  let lowest: bigint | null = null;
  inOrder(periods).forEach((period, i, all) => {
    const start = period.startedAt.getTime();
    const end = all[i + 1]?.startedAt.getTime() ?? Infinity;
    if (!period.active || start >= until.getTime() || end <= from) return;
    if (lowest === null || period.amountMinor < lowest) lowest = period.amountMinor;
  });
  return lowest;
}

/**
 * The price a reduction on show now is measured against: the lowest of the 30 days before it began. Null
 * when nothing is reduced, or when it was not on sale before at a higher price: then there is no discount
 * to show, whatever the seller typed. Every change of the price or of being reduced begins a new reduction.
 */
export function priorPrice(periods: PricePeriodLike[]): bigint | null {
  const current = inOrder(periods).at(-1);
  if (!current?.active || !current.reduced) return null;
  const prior = lowestBefore(periods, current.startedAt);
  return prior !== null && prior > current.amountMinor ? prior : null;
}
