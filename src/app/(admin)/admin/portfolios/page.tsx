import Link from "next/link";

import { PortfolioView } from "@/components/shared/portfolio-view";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { formatIstDateTime } from "@/lib/ist";
import { hidingReason } from "@/lib/portfolio/rules";
import { findStaffPortfolio, loadHiddenPortfolios } from "@/lib/portfolio/staff";

import { AllowPortfolioButton, HidePortfolioDialog } from "./decisions";

export const metadata = { title: "Portfolios" };

/** Staff look at a page that somebody reported through the complaints form, and hide it or allow it again. */
export default async function AdminPortfoliosPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  await requirePlatformAdmin();
  const { q } = await searchParams;
  const typed = typeof q === "string" ? q : "";
  const [found, hidden] = await Promise.all([findStaffPortfolio(typed), loadHiddenPortfolios()]);
  const waiting = hidden.filter((p) => p.reworkedAt);
  const list = (rows: typeof hidden) =>
    rows.length === 0 ? (
      <p className="text-sm text-muted-foreground">Nothing now.</p>
    ) : (
      <ul className="divide-y divide-border rounded-2xl border border-border">
        {rows.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
            <span className="min-w-0 break-words">
              <span className="font-bold">{p.user.name}</span>{" "}
              <span className="text-muted-foreground">
                /p/{p.slug}. {p.hiddenReason ? hidingReason(p.hiddenReason) : ""}
                {p.hiddenAt ? `, ${formatIstDateTime(p.hiddenAt)}` : ""}
              </span>
            </span>
            <Link href={`/admin/portfolios?q=${p.slug}`} className="font-bold text-primary hover:underline">
              Look at it
            </Link>
          </li>
        ))}
      </ul>
    );
  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Portfolios</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Reports come in as complaints. A page is hidden only for a reason on the list, and its person is told which.
        </p>
      </div>
      <form className="flex flex-wrap items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="portfolio-q">Address or link of the page</Label>
          <Input id="portfolio-q" name="q" defaultValue={typed} className="w-80 max-w-full" />
        </div>
        <Button type="submit" variant="outline">
          Find
        </Button>
      </form>
      {typed && !found ? (
        <p className="text-sm text-muted-foreground">No page that others can open, or that staff hid, has this address.</p>
      ) : null}
      {found ? (
        <section className="space-y-3 rounded-2xl border border-border p-5">
          <h2 className="text-base font-extrabold break-words">/p/{found.slug}</h2>
          <p className="text-sm text-muted-foreground">
            {!found.hiddenReason
              ? "Others can open it."
              : found.reworkedAt
                ? `Hidden: ${hidingReason(found.hiddenReason)}. Changed ${formatIstDateTime(found.reworkedAt)}.`
                : `Hidden: ${hidingReason(found.hiddenReason)}. Not changed since, so it can't be allowed yet.`}
          </p>
          {!found.hiddenReason ? (
            <HidePortfolioDialog portfolioId={found.id} seen={found.updatedAt.toISOString()} />
          ) : found.reworkedAt ? (
            <AllowPortfolioButton portfolioId={found.id} seen={found.updatedAt.toISOString()} />
          ) : null}
          <PortfolioView portfolio={found.page} />
        </section>
      ) : null}
      <section className="space-y-3">
        <h2 className="text-base font-extrabold">Changed, and waiting for you ({waiting.length})</h2>
        {list(waiting)}
      </section>
      <section className="space-y-3">
        <h2 className="text-base font-extrabold">Hidden ({hidden.length - waiting.length})</h2>
        {list(hidden.filter((p) => !p.reworkedAt))}
      </section>
    </div>
  );
}
