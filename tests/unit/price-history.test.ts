import { describe, expect, it } from "vitest";

import { lowestBefore, priorPrice, type PricePeriodLike } from "@/lib/commerce/price-history";
import { priceDisplay } from "@/lib/ui/price";

const DAY = 86_400_000;
const NOW = new Date("2027-02-01T00:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);
/** A price in rupees from so many days ago on. */
const from = (days: number, rupees: number, flags: Partial<PricePeriodLike> = {}): PricePeriodLike => ({
  amountMinor: BigInt(rupees * 100),
  onSale: true,
  reduced: false,
  startedAt: daysAgo(days),
  ...flags,
});
const reduced = { reduced: true };

describe("lowestBefore", () => {
  it("counts a price that began before the window and still held in it", () => {
    expect(lowestBefore([from(90, 1000), from(10, 1200)], NOW)).toBe(100_000n);
  });

  it("leaves out a price that ended before the window", () => {
    expect(lowestBefore([from(90, 500), from(40, 1000)], NOW)).toBe(100_000n);
    expect(lowestBefore([from(90, 500), from(29, 1000)], NOW)).toBe(50_000n);
  });

  it("leaves out the time it was not on sale, and knows when it never was", () => {
    expect(lowestBefore([from(20, 500, { onSale: false }), from(10, 1000)], NOW)).toBe(100_000n);
    expect(lowestBefore([from(20, 500, { onSale: false })], NOW)).toBeNull();
    expect(lowestBefore([], NOW)).toBeNull();
  });

  it("never counts a draft's price", () => {
    // Typed at 5,000, changed to 800 as reduced, then published.
    const off = { onSale: false };
    const drafted = [from(9, 5000, off), from(8, 800, { ...off, ...reduced }), from(7, 800, reduced)];
    expect(lowestBefore(drafted, daysAgo(7))).toBeNull();
    expect(priorPrice(drafted)).toBeNull();
    // Sold at 1,000, taken off sale to change the price, and published again.
    expect(
      priorPrice([from(90, 1000), from(9, 1000, off), from(8, 800, { ...off, ...reduced }), from(7, 800, reduced)]),
    ).toBe(100_000n);
  });

  it("does not need the rows in order", () => {
    expect(lowestBefore([from(10, 1200), from(90, 1000)], NOW)).toBe(100_000n);
  });
});

describe("priorPrice", () => {
  it("is the lowest price of the 30 days before the reduction began, however long ago that was", () => {
    expect(priorPrice([from(90, 1000), from(50, 800, reduced)])).toBe(100_000n);
    expect(priorPrice([from(90, 1000), from(20, 900), from(10, 1000), from(5, 800, reduced)])).toBe(
      90_000n,
    );
  });

  it("is nothing without a reduction, however the price moved", () => {
    expect(priorPrice([from(90, 1000), from(5, 800)])).toBeNull();
  });

  it("refuses a made-up discount", () => {
    // Reduced from the first day: it was never sold for more.
    expect(priorPrice([from(5, 800, reduced)])).toBeNull();
    // The same price as before, now with a higher one typed beside it.
    expect(priorPrice([from(90, 800), from(5, 800, reduced)])).toBeNull();
    // Raised for a day, to be reduced again.
    expect(priorPrice([from(90, 800), from(2, 1000), from(1, 800, reduced)])).toBeNull();
  });

  it("measures a second reduction against the first", () => {
    expect(priorPrice([from(90, 1000), from(10, 900, reduced), from(5, 800, reduced)])).toBe(90_000n);
  });
});

describe("priceDisplay", () => {
  it("strikes through the prior price only", () => {
    const periods = [from(90, 1000), from(5, 800, reduced)];
    expect(priceDisplay({ amountMinor: 80_000n, periods }).compareLabel).toBe("₹1,000");
  });

  it("shows no discount when the history was not read", () => {
    expect(priceDisplay({ amountMinor: 80_000n }).compareLabel).toBeUndefined();
  });
});
