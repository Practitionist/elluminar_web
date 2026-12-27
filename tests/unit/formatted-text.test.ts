import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { FormattedText } from "@/components/shared/formatted-text";
import { markdownToText, safeHref } from "@/lib/markdown";

import { renderPage, textOf } from "../support/render";

const html = (text: string, topHeading?: 2 | 3) =>
  renderPage(createElement(FormattedText, { text, topHeading }));

describe("formatted text", () => {
  it("shows headings, lists, links, code and bold", async () => {
    const page = await html(
      "# One\n## Two\n\n**bold** and `x < 1`\n\n- a\n- b\n\n3. c\n4. d\n\n[guide](https://a.test/x)\n\n```js\nif (a < b) {\n  go();\n}\n```",
    );
    expect(page).toMatch(/<h2[^>]*>One<\/h2><h3[^>]*>Two<\/h3>/);
    expect(page).toMatch(/<strong[^>]*>bold<\/strong>/);
    expect(page).toMatch(/<code[^>]*>x &lt; 1<\/code>/);
    expect(page).toMatch(/<ul[^>]*><li>a<\/li><li>b<\/li><\/ul>/);
    expect(page).toMatch(/<ol start="3"[^>]*><li>c<\/li><li>d<\/li><\/ol>/);
    expect(page).toMatch(/<a href="https:\/\/a\.test\/x"[^>]*rel="noopener noreferrer nofollow"[^>]*>guide<\/a>/);
    expect(page).toContain("<code>if (a &lt; b) {\n  go();\n}</code></pre>");
  });

  it("puts its headings below the one it stands under", async () => {
    expect(await html("# One\n###### Six", 3)).toMatch(/<h3[^>]*>One<\/h3><h6[^>]*>Six<\/h6>/);
  });

  it.each([
    "First line\nSecond line\n\nNew paragraph.",
    "__init__ and snake_case_name, 2 * 3 * 4, C:\\_files\\n, a_b_",
    "> quoted\n[1]: a source\nyes | no\n--|--\n~~gone~~ &amp; AT&T",
    "    indented like code\nPrice: #1, 50% off, #hashtag",
    "Dear student,\nWelcome!\n=====\nThe team",
  ])("keeps every word and line of a text written as plain text: %j", async (text) => {
    const page = await html(text);
    const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);
    expect(lines(textOf(page.replace(/<br\/>|<\/p>/g, "¶")).replaceAll("¶", "\n"))).toEqual(lines(text));
    expect(page).not.toMatch(/<(?:strong|em|h\d|pre|code|del|table|blockquote)/);
  });
});

describe("a text that wants to do harm", () => {
  const ATTACKS = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "text\n\n<div onclick=\"alert(1)\">click</div>\n\n<iframe src=//evil.test></iframe>",
    "[x](javascript:alert(1))",
    "[x](JaVaScRiPt:alert(1))",
    "[x](java&#115;cript:alert(1))",
    "[x](java\tscript:alert(1))",
    "[x](<javascript:alert(1)>)",
    "[x]( javascript:alert(1) \"title\")",
    "[x](data:text/html;base64,PHNjcmlwdD4=)",
    "[x](vbscript:msgbox)",
    "[x](//evil.test)",
    "[x](/admin)",
    "<javascript:alert(1)>",
    "![x](https://evil.test/pixel.png)",
    "![x](javascript:alert(1))",
    "[x]: javascript:alert(1)\n\n[x]",
    "**<b onmouseover=alert(1)>**",
    "`<script>`<script>alert(1)</script>",
    "```\"><script>alert(1)</script>\nx\n```",
    "# <svg onload=alert(1)>",
    "- <math><mi xlink:href=\"javascript:alert(1)\">",
  ];
  // What the renderer itself makes. An attack has to add an element, an attribute or an address to this.
  const ELEMENTS = /^(?:div|p|br|hr|h[2-6]|ul|ol|li|strong|em|code|pre|a)$/;
  const ATTRIBUTES = /^(?:class|start|tabindex|aria-label|href|target|rel)$/i;

  it.each(ATTACKS)("does nothing: %j", async (text) => {
    const page = await html(text);
    for (const [, tag, attributes] of page.matchAll(/<([a-z0-9]+)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*\/?>/gi)) {
      expect(tag).toMatch(ELEMENTS);
      for (const [, name] of attributes!.matchAll(/([^\s=]+)(?:="[^"]*")?/g)) expect(name).toMatch(ATTRIBUTES);
    }
    // Every "<" of the text itself is written as text.
    expect(page.replace(/<\/?[a-z0-9]+(?:\s[^<>]*)?>|<!--.*?-->/gi, "")).not.toContain("<");
    expect(page).not.toMatch(/href="(?!https?:|mailto:)/i);
    expect(page).not.toContain("evil.test\"");
  });

  it("allows web and mail addresses only", () => {
    expect(safeHref("https://a.test/?a=1&b=2")).toBe("https://a.test/?a=1&b=2");
    expect(safeHref("http://a.test")).toBe("http://a.test/");
    expect(safeHref("mailto:a@b.test")).toBe("mailto:a@b.test");
    for (const bad of ["javascript:alert(1)", " javascript:alert(1)", "file:///etc/passwd", "blob:x", "x", ""]) {
      expect(safeHref(bad), bad).toBeNull();
    }
  });

  it("can't make an attribute out of an address", async () => {
    const page = await html('[x](https://a.test/"onmouseover="alert(1))');
    expect(page).not.toMatch(/\sonmouseover="/);
  });

  it.each([
    ["nested lists", "- ".repeat(25_000)],
    ["open brackets", "[".repeat(50_000)],
    ["open links", "[a](".repeat(12_000)],
    ["stars", "**a*".repeat(12_000)],
    ["ticks", "`a``".repeat(12_000)],
    ["tags", "<a ".repeat(16_000)],
    ["quotes", ">".repeat(50_000)],
    ["one long list item", `- a\n${"b\n".repeat(24_000)}`],
  ])("is shown in time whatever it holds: %s", async (_name, text) => {
    const started = performance.now();
    expect((await html(text)).length).toBeGreaterThan(0);
    // It takes a tenth of a second; a pattern that explodes takes minutes.
    expect(performance.now() - started).toBeLessThan(4_000);
  });
});

describe("the words of a formatted text", () => {
  it("come without the formatting, for search results and shared links", () => {
    expect(markdownToText("# Queues\n\nLearn **fast** with `redis`:\n- one\n- [two](https://a.test)")).toBe(
      "Queues\n\nLearn fast with redis:\none\ntwo",
    );
    expect(markdownToText("Just a line.")).toBe("Just a line.");
    expect(markdownToText("")).toBe("");
  });
});
