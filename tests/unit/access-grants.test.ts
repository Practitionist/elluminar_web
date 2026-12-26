import { describe, expect, it } from "vitest";

import { earnedWithoutRefundedPurchase } from "@/lib/credentials/revoke";
import { isGrantLive } from "@/lib/learning/enrollment";

const at = (day: number) => new Date(Date.UTC(2027, 0, day));
const grant = (g: Partial<Parameters<typeof earnedWithoutRefundedPurchase>[0][number]> = {}) => ({
  startsAt: at(1),
  expiresAt: null,
  revokedAt: null,
  revokeReason: null,
  ...g,
});

describe("isGrantLive", () => {
  it("is live from its start until its end, and never once revoked", () => {
    const g = grant({ startsAt: at(5), expiresAt: at(10) });
    expect(isGrantLive(g, at(4))).toBe(false);
    expect(isGrantLive(g, at(5))).toBe(true);
    expect(isGrantLive(g, at(9))).toBe(true);
    expect(isGrantLive(g, at(10))).toBe(false);
    expect(isGrantLive(grant(), at(4000))).toBe(true);
    expect(isGrantLive(grant({ revokedAt: at(3) }), at(2))).toBe(false);
  });
});

describe("a certificate after the purchase behind it is refunded", () => {
  const issued = at(10);
  const now = at(20);
  it.each([
    ["nothing else opened the course", [], false],
    ["a licence opens it now", [grant({ startsAt: at(15) })], true],
    [
      "a licence opened it when it was earned and ended since",
      [grant({ expiresAt: at(12) })],
      true,
    ],
    [
      "a seat was revoked after it was earned",
      [grant({ revokedAt: at(12), revokeReason: "SEAT_REVOKED" as const })],
      true,
    ],
    ["a subscription had ended before it was earned", [grant({ expiresAt: at(9) })], false],
    [
      "the other purchase was refunded too",
      [grant({ revokedAt: at(12), revokeReason: "REFUNDED" as const })],
      false,
    ],
  ])("%s", (_name, others, stands) => {
    expect(earnedWithoutRefundedPurchase(others, issued, now)).toBe(stands);
  });
});
