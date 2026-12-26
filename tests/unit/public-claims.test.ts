import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { planHighlights } from "@/lib/marketing/plan-highlights";
import { learnerEntitlementsSchema } from "@/lib/validation/entitlements";

/**
 * Public pages may only describe what works. These phrases each named something that was never
 * built or never true. When one becomes true, delete its line in the pull request that builds it.
 */
const NOT_TRUE_TODAY: Array<[string, RegExp]> = [
  ["labs in the browser", /in-browser lab|embedded code lab/i],
  ["an AI tutor or AI credits", /\bAI (tutor|credits?)\b/i],
  ["a review time guarantee", /\bSLA\b|within \d+ business (hours?|days?)/i],
  ["a recorded defense", /defen[cs]e recording|recorded defen[cs]e/i],
  ["project credits", /project credit/i],
  ["priority access", /priority (seat|mentor|matching)/i],
  ["a verified portfolio", /verified (proof-of-work )?portfolio|proof-of-work portfolio/i],
  ["a free first course", /first course is free/i],
  ["purchase orders or instalments", /purchase order|\bEMI\b/],
  ["a hidden evaluation", /held-out/i],
  ["hiring", /recruiter|job-ready|hiring partner|talent[- ]pool|placement support/i],
  ["a partner badge", /(university|enterprise) partner/i],
  ["unconditional refunds", /no questions asked/i],
  ["a tax document from an unregistered company", /tax invoice|GST credit note/i],
  ["the old host", /netlify/i],
];

const ROOTS = [
  "src/app/(marketing)",
  "src/app/(storefront)",
  "src/components/marketing",
  "src/components/shared",
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

/** Comments may name what is missing; only text a visitor can read counts. */
const withoutComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("public pages claim only what exists", () => {
  const files = ROOTS.flatMap((root) => sources(join(process.cwd(), root)));

  it.each(NOT_TRUE_TODAY)("none promises %s", (_what, phrase) => {
    const offenders = files.filter((f) =>
      // Copy wraps across lines, so whitespace is collapsed before matching.
      phrase.test(withoutComments(readFileSync(f, "utf8")).replace(/\s+/g, " ")),
    );
    expect(offenders.map((f) => relative(process.cwd(), f))).toEqual([]);
  });
});

describe("planHighlights", () => {
  it("leaves out entitlements nothing in the code honours", () => {
    const everything = learnerEntitlementsSchema.parse({
      libraryAccess: true,
      cohortAccess: "PRIORITY",
      capstoneDiscountBps: 1000,
      alaCarteDiscountBps: 500,
      sprintCreditsPerMonth: 1,
      flagshipCreditsPerYear: 1,
      priorityMentorMatching: true,
      hiringVisibility: true,
      placementSupport: true,
      portfolioTier: "VERIFIED",
    });
    expect(planHighlights("CAREER", everything)).toEqual([
      "All self-paced courses in the catalogue while subscribed",
      "10% off Capstone projects",
      "5% off single purchases",
    ]);
  });

  it("says so when a plan has nothing to list", () => {
    expect(planHighlights("MENTOR", learnerEntitlementsSchema.parse({}))).toHaveLength(1);
  });
});
