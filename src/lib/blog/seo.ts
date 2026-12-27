import { BRAND } from "@/lib/brand";
import { parseIstDayStart } from "@/lib/ist";

import type { Article } from "./articles";

export const FEED_PATH = "/blog/feed.xml";

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};
const xml = (text: string) => text.replace(/[&<>"']/g, (c) => ENTITIES[c]!);

/** RSS 2.0 of the published articles, newest first. `base` is the site's address without a slash at its end. */
export function rssFeed(articles: Article[], base: string): string {
  const items = articles.map((a) => {
    const url = xml(`${base}/blog/${a.name}`);
    return [
      "<item>",
      `<title>${xml(a.title)}</title>`,
      `<link>${url}</link>`,
      `<guid>${url}</guid>`,
      `<pubDate>${parseIstDayStart(a.date).toUTCString()}</pubDate>`,
      `<description>${xml(a.summary)}</description>`,
      ...a.subjects.map((s) => `<category>${xml(s)}</category>`),
      "</item>",
    ].join("");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0"><channel>',
    `<title>${xml(BRAND.name)} blog</title>`,
    `<link>${xml(`${base}/blog`)}</link>`,
    `<description>Articles from ${xml(BRAND.name)}.</description>`,
    "<language>en-IN</language>",
    ...items,
    "</channel></rss>",
  ].join("\n");
}

/** Structured data for search engines. It says of the author only the name in the file. */
export function articleJsonLd(article: Article, base: string) {
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: article.title,
    description: article.summary,
    datePublished: article.date,
    image: `${base}${article.picture}`,
    url: `${base}/blog/${article.name}`,
    author: { "@type": "Person", name: article.author },
    publisher: { "@type": "Organization", name: BRAND.name, url: base },
    ...(article.subjects.length > 0 ? { keywords: article.subjects.join(", ") } : {}),
  };
}
