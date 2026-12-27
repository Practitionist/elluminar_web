import { beforeEach, describe, expect, it, vi } from "vitest";

const load = vi.hoisted(() => vi.fn());
vi.mock("@/lib/credentials/public-view", () => ({ loadPublicCredential: load }));

import { safeJson } from "@/components/shared/json-ld";
import { courseJsonLd, decimalPrice } from "@/lib/seo/course-json-ld";
import { credentialMetadata } from "@/lib/seo/credential";
import { shortText } from "@/lib/seo/share";

const course = {
  title: "Queues </script><script>alert(1)</script>",
  description: "Learn queues.",
  url: "https://app.test/courses/a/b",
  studio: { name: "A Studio", url: "https://app.test/c/a" },
  estimatedMinutes: 90,
  selfPacedPrice: { amountMinor: 123_405n, currency: "INR" },
  cohorts: [
    { name: "May", startsAt: new Date("2027-05-01T04:30:00Z"), price: { amountMinor: 0n, currency: "INR" }, full: true },
  ],
  rating: null,
};

describe("structured data for a course", () => {
  it("states the real price, without rounding", () => {
    expect(decimalPrice(123_405n)).toBe("1234.05");
    expect(decimalPrice(5n)).toBe("0.05");
    expect(courseJsonLd(course).offers).toMatchObject([
      { price: "1234.05", priceCurrency: "INR", category: "Paid" },
      { price: "0.00", category: "Free", availability: "https://schema.org/SoldOut" },
    ]);
  });

  it("has no offer for what is not for sale", () => {
    expect(courseJsonLd({ ...course, selfPacedPrice: null, cohorts: [] })).not.toHaveProperty("offers");
  });

  it("states stars only when the page does", () => {
    expect(JSON.stringify(courseJsonLd(course))).not.toMatch(/rating|review/i);
    expect(courseJsonLd({ ...course, rating: { average: 4.2, count: 5 } }).aggregateRating).toMatchObject({
      ratingValue: 4.2,
      reviewCount: 5,
    });
  });

  it("cannot be ended early by a title", () => {
    const json = safeJson(courseJsonLd(course));
    expect(json).not.toContain("<");
    expect(JSON.parse(json).name).toBe(course.title);
  });
});

describe("a shared certificate link", () => {
  beforeEach(() => load.mockReset());
  const credential = {
    code: "AAAA-BBBB-CCCC",
    holderName: "Asha",
    title: "Rate limiter",
    issuer: "A Studio",
    revoked: null,
    grade: "91%",
    project: { scoresHidden: true },
  };

  it("names the holder and the certificate, never a score, and stays out of search", async () => {
    load.mockResolvedValue(credential);
    const metadata = await credentialMetadata("Certificate", "AAAA-BBBB-CCCC", "/certificate");
    expect(metadata.openGraph).toMatchObject({ title: "Asha: Rate limiter" });
    expect(metadata.robots).toEqual({ index: false });
    expect(JSON.stringify(metadata)).not.toContain("91");
  });

  it.each([null, { ...credential, revoked: { at: new Date() } }])("says nothing otherwise", async (found) => {
    load.mockResolvedValue(found);
    const metadata = await credentialMetadata("Certificate", "x", "");
    expect(metadata).toEqual({ title: "Certificate", robots: { index: false } });
  });
});

describe("a description", () => {
  it("is one line, cut between words", () => {
    expect(shortText("one\n\ntwo   three")).toBe("one two three");
    expect(shortText("alpha beta gamma delta", 12)).toBe("alpha beta…");
  });
});
