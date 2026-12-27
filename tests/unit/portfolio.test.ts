import { describe, expect, it, vi } from "vitest";

const load = vi.hoisted(() => vi.fn());
vi.mock("@/lib/portfolio/public-view", () => ({ loadPublicPortfolio: load }));

import { PortfolioView } from "@/components/shared/portfolio-view";
import { linkedInAddress } from "@/lib/credentials/linkedin";
import { addressProblem, savePortfolioSchema, suggestedAddress } from "@/lib/portfolio/rules";
import { portfolioMetadata } from "@/lib/seo/portfolio";

import { renderPage, textOf } from "../support/render";

const form = {
  slug: "asha-mehta",
  headline: "",
  about: "",
  links: [] as Array<{ label: string; url: string }>,
  items: [] as Array<{ credentialId: string; workUrl: string }>,
  seen: null,
};
const accepts = (change: Partial<typeof form>) => savePortfolioSchema.safeParse({ ...form, ...change }).success;

describe("an address", () => {
  it.each(["asha-mehta", "asha-2004", "j-idiotes", "rao-supportive", "class-of-2027", "marnie-1"])("%s is fine", (slug) => {
    expect(addressProblem(slug)).toBeNull();
    expect(accepts({ slug })).toBe(true);
  });

  it.each(["elluminar", "e11uminar-team", "ellu-minar", "admin", "asha-adm1n", "official-asha", "supp0rt", "5upport"])(
    "%s looks like ours",
    (slug) => expect(addressProblem(slug)).toMatch(/a page of ours/),
  );

  it.each(["idiot", "you-idi0t", "a55hole", "mother-fucker", "fuck-you"])("%s insults", (slug) =>
    expect(addressProblem(slug)).toBe("Choose another address."),
  );

  it("holds no phone number", () => {
    expect(addressProblem("asha-98765-43210")).toMatch(/phone numbers/);
  });

  it.each(["Asha", "аsha", "asha_m", "ab", "-asha", "asha--m", "asha.m"])("%s has the wrong form", (slug) =>
    expect(accepts({ slug })).toBe(false),
  );

  it("is suggested from a name with Latin letters", () => {
    expect(suggestedAddress("Asha  Méhta")).toBe("asha-mehta");
    expect(suggestedAddress("आशा")).toBe("");
    expect(suggestedAddress("Admin")).toBe("");
  });
});

describe("the text and links of a portfolio", () => {
  it.each([
    "javascript:alert(1)",
    "data:text/html,x",
    "mailto:asha@example.com",
    "ftp://example.com",
    "//example.com",
    "https://bank.example@evil.example",
    "http://localhost",
    "https://wa.me/919876543210",
    `https://example.com/${"a".repeat(500)}`,
  ])("refuses the link %s", (url) => {
    expect(accepts({ links: [{ label: "Code", url }] })).toBe(false);
    expect(accepts({ items: [{ credentialId: crypto.randomUUID(), workUrl: url }] })).toBe(false);
  });

  it("takes at most five links, each with a name", () => {
    const link = { label: "Code", url: "https://example.com/@asha" };
    expect(accepts({ links: Array(5).fill(link) })).toBe(true);
    expect(accepts({ links: Array(6).fill(link) })).toBe(false);
    expect(accepts({ links: [{ ...link, label: " " }] })).toBe(false);
  });

  it("refuses a way to call or write, and insults, but not years", () => {
    for (const about of ["Call 98765 43210", "asha@example.com", "My mentor is an idiot"]) {
      expect(accepts({ about })).toBe(false);
      expect(accepts({ headline: about })).toBe(false);
    }
    expect(accepts({ about: "2019-2021 college\n2021-2024 work" })).toBe(true);
  });

  it("stores no hidden characters and one line for the headline", () => {
    const saved = savePortfolioSchema.parse({ ...form, headline: " Back\u202Eend\n developer " });
    expect(saved.headline).toBe("Backend developer");
  });

  it("chooses a certificate once", () => {
    const item = { credentialId: crypto.randomUUID(), workUrl: "" };
    expect(accepts({ items: [item] })).toBe(true);
    expect(accepts({ items: [item, item] })).toBe(false);
  });
});

const entry = { code: "AAAA-BBBB-CCCC", title: "Rate limiter", issuedAt: new Date("2027-01-10"), result: null, workUrl: null };
const portfolio = {
  slug: "asha-mehta",
  name: "Asha Mehta",
  headline: "Backend developer" as string | null,
  about: "<script>alert(1)</script> [me](https://example.com)" as string | null,
  inSearch: false,
  links: [{ label: "Code", url: "https://code.example.com/asha" }],
  projects: [{ ...entry, kind: "PROJECT" as const, workUrl: "https://code.example.com/work" }],
  certificates: [],
};

describe("the page", () => {
  it("shows the text as typed, and links that pass on nothing", async () => {
    const html = await renderPage(PortfolioView({ portfolio }));
    expect(html).not.toContain("<script>alert");
    expect(textOf(html)).toContain("<script>alert(1)</script> [me](https://example.com)");
    const outside = [...html.matchAll(/<a [^>]*href="https?:[^>]*>/g)].map(([tag]) => tag);
    expect(outside).toHaveLength(2);
    for (const tag of outside) expect(tag).toContain('rel="noopener noreferrer nofollow ugc"');
    // Where a link leads stands beside the owner's words for it.
    expect(textOf(html)).toContain("Code (code.example.com)");
    expect(html).toContain('href="/verify/AAAA-BBBB-CCCC"');
  });

  it("says nothing about what is missing", async () => {
    const text = textOf(await renderPage(PortfolioView({ portfolio: { ...portfolio, projects: [] } })));
    expect(text).not.toMatch(/project|certificate|passed|hidden|score/i);
  });
});

describe("what the page says about itself", () => {
  it("asks search engines in only when the owner switched that on", async () => {
    load.mockResolvedValue(portfolio);
    expect(await portfolioMetadata("asha-mehta")).toMatchObject({ title: "Asha Mehta", robots: { index: false } });
    load.mockResolvedValue({ ...portfolio, inSearch: true });
    expect(await portfolioMetadata("asha-mehta")).toMatchObject({ robots: { index: true } });
  });

  it("names nobody when there is no page to see", async () => {
    load.mockResolvedValue(null);
    expect(await portfolioMetadata("asha-mehta")).toEqual({ title: "Page not found", robots: { index: false } });
  });
});

describe("the link to LinkedIn's form", () => {
  it("carries what the certificate's public page shows, with the Indian date", () => {
    const url = new URL(
      linkedInAddress({
        title: "Queues & streams",
        issuer: "A Studio",
        // 1 January in India.
        issuedAt: new Date("2026-12-31T20:00:00Z"),
        code: "AAAA-BBBB-CCCC",
        url: "https://app.test/verify/AAAA-BBBB-CCCC",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/profile/add");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      startTask: "CERTIFICATION_NAME",
      name: "Queues & streams",
      organizationName: "A Studio",
      issueYear: "2027",
      issueMonth: "1",
      certUrl: "https://app.test/verify/AAAA-BBBB-CCCC",
      certId: "AAAA-BBBB-CCCC",
    });
  });
});
