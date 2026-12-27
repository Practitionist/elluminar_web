import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PortfolioView } from "@/components/shared/portfolio-view";
import { requireUser } from "@/lib/auth/session";
import { previewPortfolio } from "@/lib/portfolio/public-view";
import { portfoliosOn } from "@/lib/portfolio/switch";

export const metadata = { title: "Preview of your portfolio" };

export default async function PortfolioPreviewPage() {
  const { user } = await requireUser("/learn/portfolio/preview");
  if (!(await portfoliosOn())) notFound();
  const portfolio = await previewPortfolio(user.id);
  if (!portfolio) notFound();
  return (
    <div>
      <Link
        href="/learn/portfolio"
        className="inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronLeft className="size-4" />
        Your portfolio
      </Link>
      <p role="note" className="mt-3 rounded-2xl border border-border bg-muted px-5 py-4 text-sm">
        A preview of what you saved. Only you see it here.
      </p>
      <PortfolioView portfolio={portfolio} />
    </div>
  );
}
