import { describe, expect, it } from "vitest";

import { formatIstDate, formatIstDateTime } from "@/lib/ist";

describe("Indian dates and times", () => {
  // 20:00 UTC is already the next day in India.
  const late = new Date("2027-01-11T20:00:00Z");

  it("are printed in Indian time, and a time says so", () => {
    expect(formatIstDate(late)).toBe("12 Jan 2027");
    expect(formatIstDateTime(late)).toMatch(/^12 Jan 2027, 1:30\sam IST$/i);
  });
});
