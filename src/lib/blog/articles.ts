import "server-only";

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { isoDay, istDay } from "@/lib/ist";

/**
 * The blog's articles: `content/blog/<name>.md`, a header between two `---` lines and then Markdown. They are read from
 * the files both at build time and when a page is made again on the host (`outputFileTracingIncludes` in
 * next.config.ts). How to publish one: docs/product/04-blog.md.
 */
const DIR = join(process.cwd(), "content", "blog");

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const text = (max: number) =>
  z.string().min(1, "is empty").max(max, `is longer than ${max} characters`);

const headerSchema = z.strictObject({
  title: text(100),
  summary: text(200),
  date: z.iso.date("is not a date like 2027-01-31"),
  author: text(80),
  picture: z
    .string()
    .regex(
      /^\/blog\/[a-z0-9-]+\.(png|jpg)$/,
      "is not a picture like /blog/name.png or /blog/name.jpg",
    ),
  pictureAlt: text(200),
  subjects: z
    .string()
    .transform((list) =>
      list
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(text(30)).max(3, "has more than three subjects")),
  draft: z.enum(["true", "false"], "is not true or false").transform((v) => v === "true"),
});

export type Article = z.infer<typeof headerSchema> & { name: string; body: string };

/** Throws with the file and the field, so a wrong header stops the tests and the build. */
export function parseArticle(name: string, source: string): Article {
  const fail = (why: string): never => {
    throw new Error(`content/blog/${name}.md: ${why}`);
  };
  if (!NAME.test(name))
    fail("the file name may only have small letters, digits and single hyphens");
  const parts = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source.replace(/\r\n/g, "\n"));
  if (!parts) return fail("it has to start with a header between two lines of ---");
  const fields = new Map<string, string>();
  for (const line of parts[1]!.split("\n")) {
    if (!line.trim()) continue;
    const field = /^(\w+):(.*)$/.exec(line);
    if (!field) return fail(`the header line "${line}" is not "field: value"`);
    const [, key, value] = field;
    if (fields.has(key!)) fail(`"${key}" is there twice`);
    // Quotes around a whole value are not part of it.
    fields.set(key!, value!.trim().replace(/^(["'])(.*)\1$/, "$2"));
  }
  const header = headerSchema.safeParse(Object.fromEntries(fields));
  if (!header.success) {
    return fail(
      header.error.issues.map((i) => `${i.path.join(".") || "header"}: ${i.message}`).join("; "),
    );
  }
  return { ...header.data, name, body: parts[2]!.trim() };
}

/** Every article, drafts too. Only for tests and for the two functions below. */
export function readArticles(dir = DIR): Article[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md"))
    .map((file) => parseArticle(file.slice(0, -3), readFileSync(join(dir, file), "utf8")));
}

/**
 * Newest first, without drafts and dates still to come. "Today" is the Indian day of the build (next.config.ts), so
 * that the pages, the feed, the sitemap and the menu always agree: a later article appears with a later deployment.
 */
export function publishedArticles(
  articles = readArticles(),
  today = process.env.BLOG_AS_OF ?? isoDay(istDay(new Date())),
): Article[] {
  return articles
    .filter((a) => !a.draft && a.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
}

export const publishedArticle = (name: string) => publishedArticles().find((a) => a.name === name);
