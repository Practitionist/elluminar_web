import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { Token } from "marked";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FormattedText } from "@/components/shared/formatted-text";
import { parseArticle, publishedArticles, readArticles } from "@/lib/blog/articles";
import { articleJsonLd, rssFeed } from "@/lib/blog/seo";
import { parseMarkdown, safeHref, sitePath } from "@/lib/markdown";
import { MAX_PICTURE_BYTES } from "@/lib/learning/uploads";
import { readImageHeader } from "@/lib/seo/share-picture";

const HEADER = {
  title: "A title",
  summary: "A short text",
  date: "2027-01-10",
  author: "Asha Example",
  picture: "/blog/example.png",
  pictureAlt: "A picture",
  subjects: "One, Two",
  draft: "false",
};

const source = (header: Record<string, string> = {}, body = "Words.") =>
  `---\n${Object.entries({ ...HEADER, ...header })
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n")}\n---\n\n${body}\n`;

const article = (name: string, header: Record<string, string> = {}) =>
  parseArticle(name, source(header));

/** The articles of the repository, drafts too, and the invented one of the screenshots. */
const ALL = [
  ...readArticles(),
  parseArticle(
    "invented-article",
    readFileSync(join(process.cwd(), "scripts/ci/invented-article.md"), "utf8"),
  ),
];

describe("the header of an article", () => {
  it("is read", () => {
    expect(parseArticle("a-name", source({ title: '"Quoted: title"' }))).toMatchObject({
      name: "a-name",
      title: "Quoted: title",
      subjects: ["One", "Two"],
      draft: false,
      body: "Words.",
    });
  });

  it.each([
    [{ date: "10 January" }, "date: is not a date"],
    [{ date: "2027-02-30" }, "date: is not a date"],
    [{ picture: "https://elsewhere.invalid/a.png" }, "picture: is not a picture"],
    [{ subjects: "a, b, c, d" }, "subjects: has more than three"],
    [{ draft: "yes" }, "draft: is not true or false"],
    [{ title: "" }, "title: is empty"],
    [{ price: "1" }, 'Unrecognized key: "price"'],
  ])("is refused with the file and the reason: %o", (header, why) => {
    expect(() => article("a-name", header as Record<string, string>)).toThrow(
      `content/blog/a-name.md: `,
    );
    expect(() => article("a-name", header as Record<string, string>)).toThrow(why);
  });

  it("is needed, under a name that can be an address", () => {
    expect(() => parseArticle("a-name", "Words.")).toThrow("has to start with a header");
    expect(() => article("A Name")).toThrow("the file name");
  });
});

describe("what is published", () => {
  it("leaves out drafts and later dates, and starts with the newest", () => {
    const list = publishedArticles(
      [
        article("older", { date: "2027-01-01" }),
        article("draft", { draft: "true" }),
        article("later", { date: "2027-01-12" }),
        article("today", { date: "2027-01-11" }),
      ],
      "2027-01-11",
    );
    expect(list.map((a) => a.name)).toEqual(["today", "older"]);
  });

  it("has the example only as a draft", () => {
    const example = readArticles().find((a) => a.name === "example-how-to-write-an-article");
    expect(example).toMatchObject({ draft: true, title: expect.stringContaining("Example") });
  });
});

describe("the feed and the structured data", () => {
  const one = article("a-name", { title: 'Cats & <dogs> "today"' });

  it("escapes the words of the feed", () => {
    const feed = rssFeed([one], "https://site.example");
    expect(feed).toContain("<title>Cats &amp; &lt;dogs&gt; &quot;today&quot;</title>");
    expect(feed).toContain("<link>https://site.example/blog/a-name</link>");
    expect(feed).toContain("<pubDate>Sat, 09 Jan 2027 18:30:00 GMT</pubDate>");
  });

  it("names the author and nothing else about them", () => {
    expect(articleJsonLd(one, "https://site.example")).toMatchObject({
      "@type": "BlogPosting",
      image: "https://site.example/blog/example.png",
      author: { "@type": "Person", name: "Asha Example" },
    });
  });
});

describe("links and pictures of our own site", () => {
  const show = (text: string, ownSite: boolean) =>
    renderToStaticMarkup(createElement(FormattedText, { text, ownSite }));

  it("are shown in an article", () => {
    expect(show("[c](/courses)", true)).toContain('<a href="/courses"');
    expect(show("[c](/courses)", true)).not.toContain("_blank");
    expect(show("![A cat](/blog/cat.png)", true)).toContain('<img src="/blog/cat.png" alt="A cat"');
  });

  it("stay as typed in other texts", () => {
    expect(show("[c](/courses) ![A cat](/blog/cat.png)", false)).not.toMatch(/<a |<img /);
  });

  it.each([
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "https://evil.example/x.png",
    "courses",
  ])("do not include %j", (href) => {
    expect(sitePath(href)).toBeNull();
  });

  it("never include a picture from elsewhere", () => {
    expect(show("![x](https://evil.example/x.png)", true)).not.toContain("<img");
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** The pages a visitor can open, as patterns: `[anything]` in a folder name takes one part of a path. */
const ROUTES = ["(marketing)", "(storefront)", "(auth)"].flatMap((group) => {
  const root = join(process.cwd(), "src/app", group);
  return files(root)
    .filter((f) => f.endsWith("page.tsx"))
    .map((f) => {
      // A folder in brackets of its own, such as `(catalog)`, is not part of the address.
      const route = f.slice(root.length, -"/page.tsx".length).replace(/\/\([^)]*\)/g, "") || "/";
      return new RegExp(`^${route.replace(/\[[^\]]+\]/g, "[^/]+")}$`);
    });
});

const links = (tokens: Token[]): Array<{ type: string; href: string }> =>
  tokens.flatMap((token) => [
    ...(token.type === "link" || token.type === "image"
      ? [{ type: token.type, href: token.href as string }]
      : []),
    ...links(token.type === "list" ? token.items : ("tokens" in token && token.tokens) || []),
  ]);

const isFile = (path: string) => existsSync(join(process.cwd(), "public", path));

/** Why a link or picture of an article would not work, or null. */
function broken({ type, href }: { type: string; href: string }, names: string[]): string | null {
  const path = sitePath(href)?.split(/[?#]/)[0];
  if (type === "image") return path && isFile(path) ? null : "not a picture in public/";
  if (!path) return safeHref(href) ? null : "not an address: start a path of our site with /";
  if (path.startsWith("/blog/") && !isFile(path) && path !== "/blog/feed.xml") {
    return names.includes(path.slice("/blog/".length)) ? null : "no such published article";
  }
  return isFile(path) || path === "/blog/feed.xml" || ROUTES.some((r) => r.test(path))
    ? null
    : "no page has this path";
}

describe("the articles of the repository", () => {
  it("knows a good link from a broken one", () => {
    const link = (href: string) => broken({ type: "link", href }, ["there"]);
    expect(link("/courses")).toBeNull();
    expect(link("/courses/a-studio/a-course#price")).toBeNull();
    expect(link("/projects/a-studio/a-project")).toBeNull();
    expect(link("/blog/there")).toBeNull();
    expect(link("/blog/gone")).not.toBeNull();
    expect(link("/cources")).not.toBeNull();
    expect(link("courses")).not.toBeNull();
  });

  it("have only links that lead somewhere", () => {
    const names = publishedArticles(ALL, "9999-12-31").map((a) => a.name);
    const offenders = ALL.flatMap((a) =>
      links(parseMarkdown(a.body) ?? []).flatMap((link) => {
        const why = broken(link, names);
        return why ? [`${a.name}: ${link.href}: ${why}`] : [];
      }),
    );
    expect(offenders).toEqual([]);
  });

  it("have a picture that a shared link can show", () => {
    for (const a of ALL) {
      expect(isFile(a.picture), `${a.name}: ${a.picture}`).toBe(true);
      const bytes = readFileSync(join(process.cwd(), "public", a.picture));
      expect(readImageHeader(bytes), `${a.name}: not a PNG or JPEG`).not.toBeNull();
      expect(bytes.length, `${a.name}: too large`).toBeLessThanOrEqual(MAX_PICTURE_BYTES);
    }
  });

  const PRICE = /(₹|\bRs\b\.?|\bINR\b)\s*\d/i;

  it("sees a price written as text", () => {
    for (const price of ["₹500", "₹ 1,200", "Rs 500", "Rs.500", "INR 500"]) {
      expect(price).toMatch(PRICE);
    }
    expect("The first 3 hours").not.toMatch(PRICE);
  });

  it("never write a price, because prices change", () => {
    const offenders = ALL.filter((a) =>
      PRICE.test([a.title, a.summary, a.pictureAlt, a.body].join("\n")),
    );
    expect(offenders.map((a) => a.name)).toEqual([]);
  });
});
