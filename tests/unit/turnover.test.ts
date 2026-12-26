import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { turnoverLevel } from "@/lib/commerce/turnover";

describe("turnoverLevel", () => {
  it("warns from three quarters of the limit and says when it is reached", () => {
    const limit = 200_000_000n;
    expect(turnoverLevel(149_999_999n, limit)).toBe("below");
    expect(turnoverLevel(150_000_000n, limit)).toBe("near");
    expect(turnoverLevel(199_999_999n, limit)).toBe("near");
    expect(turnoverLevel(limit, limit)).toBe("reached");
  });
});
