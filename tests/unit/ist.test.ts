import { describe, expect, it } from "vitest";

import {
  formatIstDate,
  formatIstDateTime,
  istDay,
  istDayStart,
  parseIstDateTime,
  parseIstDayEnd,
  parseIstDayStart,
} from "@/lib/ist";

describe("Indian dates and times", () => {
  // 20:00 UTC is already the next day in India.
  const late = new Date("2027-01-11T20:00:00Z");

  it("are printed in Indian time, and a time says so", () => {
    expect(formatIstDate(late)).toBe("12 Jan 2027");
    expect(formatIstDateTime(late)).toMatch(/^12 Jan 2027, 1:30\sam IST$/i);
  });
});

describe("Indian days", () => {
  it("change at midnight in India, whatever the server's zone", () => {
    const midnight = new Date("2027-01-11T18:30:00Z");
    expect(istDay(midnight) - istDay(new Date(midnight.getTime() - 1))).toBe(1);
    expect(istDayStart(istDay(midnight))).toEqual(midnight);
    expect(istDayStart(istDay(midnight), 9).toISOString()).toBe("2027-01-12T03:30:00.000Z");
  });
});

describe("Indian form inputs", () => {
  it("are read as Indian time, wherever the browser is", () => {
    expect(parseIstDateTime("2027-01-12T10:00").toISOString()).toBe("2027-01-12T04:30:00.000Z");
    expect(parseIstDayStart("2027-01-12").toISOString()).toBe("2027-01-11T18:30:00.000Z");
    expect(parseIstDayEnd("2027-01-12").toISOString()).toBe("2027-01-12T18:29:59.999Z");
  });

  it("give an invalid date for anything else", () => {
    for (const value of ["", "tomorrow", "2027-01-12", "2027-01-12T10:00Z"]) {
      expect(Number.isNaN(parseIstDateTime(value).getTime())).toBe(true);
    }
    expect(Number.isNaN(parseIstDayEnd("").getTime())).toBe(true);
  });
});
