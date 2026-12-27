import { describe, expect, it } from "vitest";

import { unpaidOrderBlocker } from "@/lib/commerce/pay-now";

const NOW = new Date("2026-06-10T00:00:00Z");
const inMinutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
type Order = Parameters<typeof unpaidOrderBlocker>[0];
const order = (over: Partial<Order> = {}): Order => ({
  status: "PENDING_PAYMENT",
  expiresAt: inMinutes(20),
  couponId: null,
  items: [{ cohortId: null, product: { status: "PUBLISHED" } }],
  payments: [{ status: "CREATED", mode: "TEST" }],
  ...over,
});
const why = (over?: Partial<Order>) => unpaidOrderBlocker(order(over), "TEST", NOW);

describe("an unpaid order", () => {
  it("can be paid while it lasts and its payment is open", () => {
    expect(why()).toBeNull();
    expect(why({ expiresAt: inMinutes(2) })).toBeNull();
  });

  it("says why it can't", () => {
    expect(why({ status: "EXPIRED" })).toContain("ran out");
    expect(why({ expiresAt: inMinutes(-1) })).toContain("ran out");
    // A held seat or coupon needs time left to pay it.
    expect(why({ expiresAt: inMinutes(2), couponId: "c1" })).toContain("ran out");
    expect(why({ items: [{ cohortId: null, product: { status: "DRAFT" } }] })).toContain("no longer on sale");
    expect(why({ payments: [{ status: "CREATED", mode: "LIVE" }] })).toContain("can't be paid");
    expect(why({ payments: [{ status: "FAILED", mode: "TEST" }] })).toContain("can't be paid");
    expect(unpaidOrderBlocker(order(), null, NOW)).toContain("can't take payments");
  });
});
