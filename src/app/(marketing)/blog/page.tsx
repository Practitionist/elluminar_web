import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ArticleByline } from "@/components/marketing/article-byline";
import { publishedArticles } from "@/lib/blog/articles";
import { FEED_PATH } from "@/lib/blog/seo";
import { BRAND } from "@/lib/brand";
import { shareMetadata } from "@/lib/seo/share";

export const metadata: Metadata = {
  ...shareMetadata({ title: "Blog", description: `Articles from ${BRAND.name}.`, path: "/blog" }),
  alternates: { types: { "application/rss+xml": FEED_PATH } },
};

export default function BlogPage() {
  const articles = publishedArticles();
  // Until the first article there is no blog.
  if (articles.length === 0) notFound();

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-12">
      <h1 className="font-display text-4xl font-medium tracking-tight">Blog</h1>
      <p className="text-muted-foreground mt-2 text-sm">
        <a href={FEED_PATH} className="underline underline-offset-4">
          Follow with a feed reader
        </a>
      </p>
      <ul className="mt-10 space-y-12">
        {articles.map((article) => (
          <li key={article.name}>
            <article className="space-y-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- a file of our own site */}
              <img
                src={article.picture}
                alt={article.pictureAlt}
                loading="lazy"
                className="aspect-[1200/630] w-full rounded-xl object-cover"
              />
              <h2 className="font-display text-2xl font-medium tracking-tight">
                <Link href={`/blog/${article.name}`} className="hover:text-primary">
                  {article.title}
                </Link>
              </h2>
              <ArticleByline article={article} />
              <p>{article.summary}</p>
            </article>
          </li>
        ))}
      </ul>
    </div>
  );
}
