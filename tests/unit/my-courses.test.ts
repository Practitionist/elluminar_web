import { describe, expect, it, vi } from "vitest";

import { byNewestAccess } from "@/lib/learning/my-courses";

vi.mock("@/lib/db", () => ({ db: {} }));

const NOW = new Date("2026-06-10T00:00:00Z");
const day = (d: number) => new Date(Date.UTC(2026, 5, d));
const grant = (startsAt: Date, end: { expiresAt?: Date; revokedAt?: Date } = {}) => ({
  startsAt,
  expiresAt: end.expiresAt ?? null,
  revokedAt: end.revokedAt ?? null,
});

describe("my courses", () => {
  it("lists what is open first, the newest access first, and marks what ended", () => {
    const list = byNewestAccess(
      [
        { id: "old", grants: [grant(day(1))] },
        { id: "refunded", grants: [grant(day(9), { revokedAt: day(9) })] },
        { id: "new", grants: [grant(day(8))] },
        { id: "expired", grants: [grant(day(2), { expiresAt: day(5) })] },
        { id: "bought again", grants: [grant(day(1), { revokedAt: day(2) }), grant(day(9))] },
      ],
      NOW,
    );
    expect(list.map((c) => [c.enrollment.id, c.live])).toEqual([
      ["bought again", true],
      ["new", true],
      ["old", true],
      ["refunded", false],
      ["expired", false],
    ]);
  });

  it("leaves out access that has not started and an enrolment with none", () => {
    expect(byNewestAccess([{ grants: [grant(day(20))] }, { grants: [] }], NOW)).toEqual([]);
  });
});
