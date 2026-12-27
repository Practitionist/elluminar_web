import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { COMPLAINT_KEPT_DAYS, SPAM_KEPT_DAYS } from "@/lib/complaints/daily";
import { APPEAL_WINDOW_DAYS } from "@/lib/learning/appeals";

/** What a visitor reads on a page, with the line breaks of the source taken out. */
const page = (name: string) =>
  readFileSync(join(process.cwd(), "src/app/(marketing)", name, "page.tsx"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ");

const LEGAL = [
  "terms",
  "privacy",
  "refund-policy",
  "contact",
  "complaints",
  "content-removal",
  "how-reviews-work",
  "delivery",
  "about",
];

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "generated" ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });

describe("the legal pages", () => {
  it.each(LEGAL)("%s uses today's role words and stays a draft", (name) => {
    const text = page(name);
    expect(text).toContain("<LegalShell");
    expect(text).not.toMatch(/\b(learners?|creators?|universit(y|ies)|independent (sellers?|parties))\b/i);
  });

  it("say what is deleted on a timer, with the numbers the code uses", () => {
    const text = page("privacy");
    expect(text).not.toContain("Nothing is deleted on a timer");
    expect(text).toContain("after 90 days");
    expect(text).toContain("30 days after their time");
    expect([COMPLAINT_KEPT_DAYS, SPAM_KEPT_DAYS]).toEqual([730, 90]);
    expect(text).toContain("2 years after we answered it");
  });

  it("name the breach check, the public credential page and the appeal", () => {
    expect(page("privacy")).toContain("Have I Been Pwned");
    expect(page("privacy")).toContain("The mentor is named only if they agreed");
    expect(page("terms")).toContain(`within ${APPEAL_WINDOW_DAYS} days`);
  });

  it("nothing in the product is called an internship", () => {
    const offenders = sources(join(process.cwd(), "src")).filter((path) =>
      /\binternships?\b/i.test(readFileSync(path, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
