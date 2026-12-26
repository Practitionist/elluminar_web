import { describe, expect, it } from "vitest";

import { uuidv7 } from "@/lib/uuid";

describe("uuidv7", () => {
  it("has the version, the variant and the time in front", () => {
    const at = Date.UTC(2026, 10, 11);
    const id = uuidv7(at);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(parseInt(id.replace("-", "").slice(0, 12), 16)).toBe(at);
  });

  it("sorts by time and does not repeat", () => {
    expect(uuidv7(1_000_000_000_000) < uuidv7(1_000_000_000_001)).toBe(true);
    expect(new Set(Array.from({ length: 1000 }, () => uuidv7(1))).size).toBe(1000);
  });
});
