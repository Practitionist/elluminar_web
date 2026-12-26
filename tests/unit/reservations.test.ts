import { describe, expect, it } from "vitest";

import { couponCapReached } from "@/lib/commerce/reservations";

const usage = (u: Partial<Parameters<typeof couponCapReached>[0]>) => ({
  maxRedemptions: null,
  maxPerUser: 1,
  usedByAll: 0,
  usedByUser: 0,
  ...u,
});

describe("couponCapReached", () => {
  it("allows the last use and refuses the one after", () => {
    expect(couponCapReached(usage({ maxRedemptions: 3, usedByAll: 2 }))).toBeNull();
    expect(couponCapReached(usage({ maxRedemptions: 3, usedByAll: 3 }))).toBe("total");
  });

  it("counts a person's own uses against their cap", () => {
    expect(couponCapReached(usage({ usedByUser: 1, usedByAll: 1 }))).toBe("user");
    expect(couponCapReached(usage({ maxPerUser: 2, usedByUser: 1, usedByAll: 1 }))).toBeNull();
  });

  it("has no total cap when none is set", () => {
    expect(couponCapReached(usage({ usedByAll: 1_000_000 }))).toBeNull();
  });
});
