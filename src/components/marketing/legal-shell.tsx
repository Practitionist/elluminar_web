import Link from "next/link";

import { BRAND } from "@/lib/brand";
import { anythingOnSale, whatIsOnSale } from "@/lib/launch";

/**
 * Shared chrome for legal/policy pages (/terms, /privacy, /refund-policy, /contact and the others in the
 * footer's Legal column). A changed sentence is listed in docs/product/legal-wording-review.md.
 * The text states what the code does today, so change it in the same pull request as the behaviour.
 * It is a draft: counsel reviews it before launch (old#36), and the page says so.
 */
export async function LegalShell({
  title,
  effectiveDate,
  children,
}: {
  title: string;
  effectiveDate: string;
  children: React.ReactNode;
}) {
  const launched = anythingOnSale(await whatIsOnSale());
  return (
    <div className="container max-w-3xl px-4 py-14 md:px-6 md:py-20">
      <p className="text-sm font-bold tracking-wide text-primary uppercase">
        Legal
      </p>
      <h1 className="font-display mt-2 text-4xl font-medium tracking-tight md:text-5xl">
        {title}
      </h1>
      <p className="text-muted-foreground mt-3 text-sm">
        Effective {effectiveDate} ·{" "}
        <Link href="/contact" className="underline underline-offset-4">
          Questions? Contact us
        </Link>
      </p>
      <p className="mt-6 rounded-2xl border border-dashed border-border bg-muted/40 px-5 py-4 text-sm text-muted-foreground">
        Draft. {launched ? null : `${BRAND.name} has not launched and nothing is on sale yet. `}This page
        describes how the platform works today. Its wording can still change
        {launched ? null : " until launch"}, and a company detail that is missing is marked as not
        published yet.
      </p>
      <div className="mt-10 space-y-8">{children}</div>
    </div>
  );
}

export function LegalSection({
  heading,
  children,
}: {
  heading: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h2 className="font-display text-2xl font-medium tracking-tight">
        {heading}
      </h2>
      <div className="text-muted-foreground space-y-3 text-[15px] leading-relaxed [&_li]:ml-5 [&_li]:list-disc [&_strong]:font-semibold [&_strong]:text-foreground">
        {children}
      </div>
    </section>
  );
}
