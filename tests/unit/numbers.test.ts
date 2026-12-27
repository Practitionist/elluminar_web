import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { periodLabel, periods, periodStart, timeInWords } from "@/lib/numbers/periods";
import { LEAST_PEOPLE, shown, shownBar } from "@/lib/numbers/threshold";
import * as words from "@/lib/numbers/words";

const upTo = (n: number) => Array.from({ length: n + 1 }, (_, i) => i);

describe("what a studio may see of a small number", () => {
  it("says the same for nought to four people", () => {
    expect(LEAST_PEOPLE).toBe(5);
    expect(new Set(upTo(4).map((n) => JSON.stringify(shown(n))))).toEqual(
      new Set([JSON.stringify({ atLeast: 0, words: "fewer than 5" })]),
    );
  });

  it("shows the group of five above that", () => {
    expect([5, 9, 10, 14, 137].map((n) => shown(n).words)).toEqual([
      "5 to 9", "5 to 9", "10 to 14", "10 to 14", "135 to 139",
    ]);
  });

  it("never lets a number, or the difference of two, stand for one to four people", () => {
    for (const a of upTo(60)) {
      // Five different counts look the same, so none can be read back.
      expect(upTo(80).filter((b) => shown(b).words === shown(a).words)).toHaveLength(LEAST_PEOPLE);
      for (const b of upTo(60)) {
        const difference = Math.abs(shown(a).atLeast - shown(b).atLeast);
        expect(difference === 0 || difference >= LEAST_PEOPLE).toBe(true);
      }
    }
  });

  it("draws the bar from the shown numbers, so its length tells no more", () => {
    const all = shown(24);
    expect(shownBar("Some", 10, all).share).toBe(shownBar("Some", 14, all).share);
    expect(shownBar("Some", 10, all).share).toBe(0.5);
    expect(shownBar("Few", 4, all).share).toBe(0);
    expect(shownBar("Few", 3, shown(3)).share).toBe(0);
  });
});

describe("months and weeks of the Indian calendar", () => {
  it("starts a month at midnight in India", () => {
    const keys = periods("month", new Date("2027-01-31T18:29:59Z"));
    expect([keys.length, keys[0], keys.at(-1)]).toEqual([12, "2026-02-01", "2027-01-01"]);
    expect(periods("month", new Date("2027-01-31T18:30:00Z")).at(-1)).toBe("2027-02-01");
    expect(periodStart("2027-02-01").toISOString()).toBe("2027-01-31T18:30:00.000Z");
  });

  it("starts a week on Monday", () => {
    // 10 January 2027 is a Sunday.
    const keys = periods("week", new Date("2027-01-10T18:29:59Z"));
    expect([keys.length, keys.at(-2), keys.at(-1)]).toEqual([52, "2026-12-28", "2027-01-04"]);
    expect(periods("week", new Date("2027-01-10T18:30:00Z")).at(-1)).toBe("2027-01-11");
  });

  it("names them", () => {
    expect(periodLabel("month", "2027-02-01")).toBe("Feb 2027");
    expect(periodLabel("week", "2027-01-04")).toBe("From 4 Jan 2027");
  });

  it("says a time in words", () => {
    expect([0, 60, 3000, 3600, 86_400, 3 * 86_400].map(timeInWords)).toEqual([
      "less than a minute", "1 minute", "50 minutes", "1 hour", "24 hours", "3 days",
    ]);
  });
});

it("the doc repeats every definition of the page word for word", () => {
  const doc = readFileSync(join(process.cwd(), "docs/product/05-numbers.md"), "utf8").replace(/\s+/g, " ");
  const { STEPS, OTHER_WAYS, MONEY, TYPICAL_TIME, LEFT_OUT, MONEY_IS_WHOLE, NOT_COUNTED } = words;
  const sentences = [
    ...[STEPS, OTHER_WAYS, MONEY].flatMap((group) => Object.values(group).flatMap((d) => [d.label, d.means])),
    TYPICAL_TIME, LEFT_OUT, MONEY_IS_WHOLE, NOT_COUNTED,
  ];
  expect(sentences.filter((s) => !doc.includes(s))).toEqual([]);
});
