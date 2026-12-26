import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Servers run in UTC, so a date printed without a time zone can be the previous day in India.
 * Every `toLocale...String` call must name a `timeZone`; use `src/lib/ist.ts`.
 */
const SRC = join(process.cwd(), "src");

/** Calls without a zone that are allowed, as the most one file may hold. */
const ALLOWED: Record<string, number> = {
  // Numbers, not dates.
  "app/(admin)/admin/moderation/page.tsx": 2,
  "app/(admin)/admin/payouts/record-payout-dialog.tsx": 1,
  // Its rupee amount; the two dates are moved to `formatIstDate` by another change.
  "app/(studio)/studio/[tenantSlug]/courses/[courseId]/cohorts-panel.tsx": 3,
  // One date, moved to `formatIstDate` by another change.
  "app/(org)/org/[tenantSlug]/programs/[programId]/program-cohorts-panel.tsx": 1,
};

const CALL = /\.toLocale(?:Date|Time)?String\(([^()]*)\)/g;

const zonelessCalls = (source: string) =>
  [...source.matchAll(CALL)].filter(([, args]) => !args!.includes("timeZone")).length;

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "generated" ? [] : files(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });

describe("dates are printed in a named time zone", () => {
  it("sees a call with no zone, over several lines too", () => {
    expect(zonelessCalls('d.toLocaleDateString("en-IN")')).toBe(1);
    expect(zonelessCalls('d.toLocaleString("en-IN", {\n dateStyle: "medium",\n })')).toBe(1);
    expect(zonelessCalls('d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })')).toBe(0);
  });

  it("finds no new one in src", () => {
    const offenders = files(SRC).flatMap((file) => {
      const name = relative(SRC, file).split(sep).join("/");
      const count = zonelessCalls(readFileSync(file, "utf8"));
      return count > (ALLOWED[name] ?? 0) ? [name] : [];
    });
    expect(offenders).toEqual([]);
  });
});
