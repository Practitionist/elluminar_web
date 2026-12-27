import { env } from "@/env";
import { publishedArticles } from "@/lib/blog/articles";
import { rssFeed } from "@/lib/blog/seo";

export const dynamic = "force-static";

export function GET() {
  const articles = publishedArticles();
  if (articles.length === 0) return new Response("Not found", { status: 404 });
  return new Response(rssFeed(articles, env.NEXT_PUBLIC_APP_URL), {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
}
