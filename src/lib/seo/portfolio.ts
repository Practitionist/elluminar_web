import type { Metadata } from "next";

import { loadPublicPortfolio } from "@/lib/portfolio/public-view";
import { shareMetadata } from "@/lib/seo/share";

/**
 * A hidden page says the same as one that never was. Search engines are asked in only when the owner switched that on. There is
 * no picture for a shared link: its address would answer for hidden pages too.
 */
export async function portfolioMetadata(slug: string): Promise<Metadata> {
  const portfolio = await loadPublicPortfolio(slug);
  if (!portfolio) return { title: "Page not found", robots: { index: false } };
  const { title, description, openGraph } = shareMetadata({
    title: portfolio.name,
    description: portfolio.headline,
    path: `/p/${portfolio.slug}`,
  });
  return {
    title,
    description,
    openGraph,
    twitter: { card: "summary", title: portfolio.name, description },
    robots: portfolio.inSearch ? { index: true } : { index: false },
  };
}
