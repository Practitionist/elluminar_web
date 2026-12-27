import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { keptSince, RETENTION } from "@/lib/retention";

const doc = readFileSync("docs/start-here/06-security.md", "utf8");

/** The number of days as the list for people writes it. */
const inWords = (days: number) =>
  days === 1 ? "1 day" : days % 365 === 0 && days > 365 ? `${days / 365} years` : days === 365 ? "12 months" : `${days} days`;

describe("how long data is kept", () => {
  it.each(Object.entries(RETENTION))("the list in the documentation has %s as the code does", (name, { days, confirmed }) => {
    const row = doc.split("\n").find((line) => line.startsWith("|") && line.includes(`\`${name}\``));
    expect(row, `a row for ${name}`).toBeDefined();
    expect(row).toContain(inWords(days));
    expect(row).toContain(confirmed === "AGREED" ? "Agreed" : "Proposal");
  });

  it("counts back from now", () => {
    expect(keptSince("reportFiles", new Date("2027-01-31T10:00:00Z"))).toEqual(new Date("2027-01-01T10:00:00Z"));
  });
});
