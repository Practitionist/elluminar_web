import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/actions/reviews", () => ({ reportReview: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { ProductReviews } from "@/components/shared/product-reviews";
import { ReviewText } from "@/components/shared/review-text";
import type { PublicReview } from "@/lib/reviews/public";
import {
  averageOf,
  needsALook,
  REVIEW_REMOVAL_REASONS,
  saveReviewSchema,
  shortName,
  SOURCE_TEXT,
} from "@/lib/reviews/rules";

import { renderPage, textOf } from "../support/render";

const PRODUCT = "0190a5f0-0000-7000-8000-000000000001";
const parse = (body: string, stars = 3) =>
  saveReviewSchema.safeParse({ productId: PRODUCT, stars, body, showName: false, nameWasShown: false, saysPassed: false });
const GOOD = "Clear lessons, and the exercises took me further.";

const review = (over: Partial<PublicReview> = {}): PublicReview => ({
  id: "r",
  stars: 4,
  body: GOOD,
  by: "A student",
  source: SOURCE_TEXT.BOUGHT.COURSE,
  passed: false,
  refunded: false,
  writtenAt: new Date("2027-01-10T06:00:00Z"),
  editedAt: null,
  answer: null,
  ...over,
});

describe("what staff read before it goes online", () => {
  it.each([
    "The mentor is an idiot and should not teach.",
    "Total MORONS run this place, stay away.",
    "Ye instructor chutiya hai, paisa waste mat karo.",
    "यह शिक्षक कमीना है, पैसे मत दो।",
    "Good course. Call me on 98765 43210 for notes.",
    "Good course. Call 9.8.7.6.5.4.3.2.1.0 for notes.",
    "Good course. Call `9876543210` for notes.",
    "अच्छा कोर्स। मेरा नंबर ९८७६५४३२१० है।",
    "Write to me at someone@example.com for the answers.",
  ])("%s", (text) => expect(needsALook(text)).toBe(true));

  it.each([
    "Useless and boring. A complete waste of time and money.",
    "The worst course I ever took. The instructor explains badly and never answers.",
    "Assignments pass 12 of 15 tests, and the class of 2026 took 1500 minutes.",
    "The course on Essex classics was assessed fairly.",
    GOOD,
  ])("not: %s", (text) => expect(needsALook(text)).toBe(false));

  it("depends on the text alone, so one star and five stars go the same way", () => {
    // There is no second argument through which the stars could come in.
    expect(needsALook).toHaveLength(1);
    for (const text of [GOOD, "The mentor is an idiot and should not teach."]) {
      const results = [1, 5].map((stars) => {
        const { data } = parse(text, stars);
        return needsALook(data!.body);
      });
      expect(results[0]).toBe(results[1]);
    }
  });

  it("has no reason to take a review down because it is negative", () => {
    expect(Object.keys(REVIEW_REMOVAL_REASONS)).toEqual([
      "INSULT",
      "PERSONAL_DATA",
      "ADVERTISING",
      "NOT_ABOUT_ITEM",
      "UNLAWFUL",
    ]);
  });
});

describe("the text of a review", () => {
  it("has 20 to 2,000 characters, counted without blanks at its ends", () => {
    expect(parse("x".repeat(19)).success).toBe(false);
    expect(parse(`${"x".repeat(19)}      `).success).toBe(false);
    expect(parse("x".repeat(20)).success).toBe(true);
    // One letter for the database, two for JavaScript.
    expect(parse("😀".repeat(2000)).success).toBe(true);
    expect(parse("x".repeat(2001)).success).toBe(false);
  });

  it("has 1 to 5 whole stars", () => {
    expect([0, 1, 5, 6, 2.5].map((stars) => parse(GOOD, stars).success)).toEqual([false, true, true, false, false]);
  });

  it("loses hidden characters and keeps its paragraphs", () => {
    expect(parse("First \u202Eparagraph of it.\r\n\r\n\r\n\r\nSecond.\u0000").data?.body).toBe(
      "First paragraph of it.\n\nSecond.",
    );
  });
});

describe("the name on a review", () => {
  it.each([
    ["Asha Mehta", "Asha M."],
    ["asha  devi mehta", "asha M."],
    ["Asha", "Asha"],
    ["आशा मेहता", "आशा मे."],
    ["  ", "A student"],
  ])("%s is %s", (name, short) => expect(shortName(name)).toBe(short));
});

describe("the average", () => {
  it("appears from five reviews on, with one decimal", () => {
    expect(averageOf({ count: 0, sum: 0 })).toBeNull();
    expect(averageOf({ count: 4, sum: 20 })).toBeNull();
    expect(averageOf({ count: 5, sum: 23 })).toBe(4.6);
    expect(averageOf({ count: 7, sum: 22 })).toBe(3.1);
  });
});

describe("a review on the page", () => {
  it("does nothing with markup and links in it", async () => {
    const body =
      '<script>alert(1)</script> <img src=x onerror=alert(1)> [here](javascript:alert(1)) https://example.com **bold**';
    const html = await renderPage(
      createElement(ReviewText, {
        review: review({ body, answer: { text: body, at: new Date(), beforeEdit: false } }),
        studio: "A Studio",
      }),
    );
    expect(html).not.toMatch(/<(script|img|a|strong)\b/);
    expect(textOf(html).split(body)).toHaveLength(3);
  });

  it("shows no section at all while there are none, and no average below five", async () => {
    const show = (reviews: PublicReview[], rating: { average: number; count: number } | null) =>
      renderPage(createElement(ProductReviews, { loaded: { reviews, rating }, studio: "A Studio" }));
    expect(await show([], null)).toBe("");
    const four = textOf(await show(Array.from({ length: 4 }, (_, i) => review({ id: String(i) })), null));
    expect(four).not.toContain("out of 5,");
    const five = textOf(
      await show(Array.from({ length: 5 }, (_, i) => review({ id: String(i) })), { average: 4, count: 5 }),
    );
    expect(five).toContain("4.0 out of 5, from 5 reviews");
  });
});
