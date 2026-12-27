import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ArticleByline } from "@/components/marketing/article-byline";
import { FormattedText } from "@/components/shared/formatted-text";
import { env } from "@/env";
import { publishedArticle, publishedArticles } from "@/lib/blog/articles";
import { articleJsonLd, FEED_PATH } from "@/lib/blog/seo";
import { shareMetadata } from "@/lib/seo/share";

// Only the articles that were published when the site was built. Any other name is not found.
export const dynamicParams = false;
export const generateStaticParams = () => publishedArticles().map(({ name }) => ({ name }));

type Props = { params: Promise<{ name: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const article = publishedArticle((await params).name);
  if (!article) notFound();
  const share = shareMetadata({
    title: article.title,
    description: article.summary,
    path: `/blog/${article.name}`,
  });
  return {
    ...share,
    openGraph: {
      ...share.openGraph,
      type: "article",
      publishedTime: article.date,
      authors: [article.author],
    },
    alternates: { types: { "application/rss+xml": FEED_PATH } },
  };
}

export default async function ArticlePage({ params }: Props) {
  const article = publishedArticle((await params).name);
  if (!article) notFound();
  const jsonLd = articleJsonLd(article, env.NEXT_PUBLIC_APP_URL);

  return (
    <article className="mx-auto w-full max-w-3xl space-y-6 px-4 py-12">
      <script
        type="application/ld+json"
        // A `<` in a title must not end the script.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      <p className="text-sm">
        <Link href="/blog" className="underline underline-offset-4">
          All articles
        </Link>
      </p>
      <h1 className="font-display text-4xl font-medium tracking-tight break-words">
        {article.title}
      </h1>
      <ArticleByline article={article} />
      {/* eslint-disable-next-line @next/next/no-img-element -- a file of our own site */}
      <img
        src={article.picture}
        alt={article.pictureAlt}
        className="aspect-[1200/630] w-full rounded-xl object-cover"
      />
      <FormattedText text={article.body} ownSite />
    </article>
  );
}
