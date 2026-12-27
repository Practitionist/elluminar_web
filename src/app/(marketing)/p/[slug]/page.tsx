import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PortfolioView } from "@/components/shared/portfolio-view";
import { loadPublicPortfolio } from "@/lib/portfolio/public-view";
import { portfolioMetadata } from "@/lib/seo/portfolio";

/** Read anew each time, so a page that was hidden is gone at once. */
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return portfolioMetadata((await params).slug);
}

export default async function PortfolioPage({ params }: Props) {
  const portfolio = await loadPublicPortfolio((await params).slug);
  if (!portfolio) notFound();
  return <PortfolioView portfolio={portfolio} />;
}
