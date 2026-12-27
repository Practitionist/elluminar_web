import type { ReactNode } from "react";
import Link from "next/link";

import { AuthLink } from "@/components/auth/auth-link";
import { CookieSettingsLink } from "@/components/cookie-consent";
import { CompanyDetail } from "@/components/marketing/company-details";
import { APPLY_AS_MENTOR_PATH, OPEN_STUDIO_PATH } from "@/components/marketing/teach-paths";
import { Button } from "@/components/ui/button";
import { publishedArticles } from "@/lib/blog/articles";
import { BRAND } from "@/lib/brand";
import { getCompanyDetails } from "@/lib/company";

const COLUMNS: { title: string; links: [string, string][]; extra?: ReactNode }[] = [
  {
    title: "Product",
    links: [
      ["Courses", "/courses"],
      ["Projects", "/projects"],
      ["Pricing", "/pricing"],
      ["Verify a credential", "/verify"],
    ],
  },
  {
    title: "Company",
    links: [
      ["Become an instructor", OPEN_STUDIO_PATH],
      ["Become a mentor", APPLY_AS_MENTOR_PATH],
      ["Blog", "/blog"],
      ["About us", "/about"],
      ["Contact us", "/contact"],
      ["Complaints", "/complaints"],
    ],
    extra: (
      <>
        <li>
          <AuthLink href="/sign-in" className="transition-colors hover:text-white">
            Sign in
          </AuthLink>
        </li>
        <li>
          <AuthLink href="/sign-up" className="transition-colors hover:text-white">
            Get started
          </AuthLink>
        </li>
      </>
    ),
  },
  {
    title: "Legal",
    links: [
      ["Privacy", "/privacy"],
      ["Terms", "/terms"],
      ["Refund policy", "/refund-policy"],
      ["Delivery", "/delivery"],
      ["Content removal", "/content-removal"],
      ["How reviews work", "/how-reviews-work"],
    ],
    extra: (
      <li>
        <CookieSettingsLink />
      </li>
    ),
  },
];

/** Indian law wants the company's details on the home page, so they are in the footer of every page. */
export async function SiteFooter() {
  const company = await getCompanyDetails();
  const year = new Date().getFullYear();
  // Without an article there is no blog to link to.
  const hasBlog = publishedArticles().length > 0;

  return (
    <footer className="relative mt-auto overflow-hidden text-white">
      <div className="gradient-primary absolute inset-0" />
      <div className="noise absolute inset-0" />
      <div className="relative container px-4 md:px-6">
        {/* Closing CTA */}
        <div className="flex flex-col items-center gap-6 border-b border-white/15 py-12 text-center md:flex-row md:justify-between md:text-left">
          <div className="max-w-xl">
            <h2 className="font-display text-3xl font-medium tracking-tight md:text-4xl">
              Ready to prove it?
            </h2>
            <p className="mt-2 text-white/85">
              An account is free. You pay only for the courses and projects you
              choose.
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button
              render={<AuthLink href="/sign-up" />}
              size="lg"
              className="rounded-full bg-white px-7 font-bold text-primary hover:bg-white/90"
            >
              Create an account
            </Button>
            <Button
              render={<Link href="/verify" />}
              size="lg"
              variant="outline"
              className="rounded-full border-white/50 bg-transparent px-7 font-bold text-white hover:bg-white/10 hover:text-white"
            >
              Verify a credential
            </Button>
          </div>
        </div>

        {/* Link columns */}
        <div className="grid gap-8 py-12 sm:grid-cols-2 md:grid-cols-4">
          <div className="space-y-3">
            <div className="text-xl font-extrabold tracking-tight">
              {BRAND.name}
            </div>
            <p className="max-w-xs text-sm text-white/80">
              Learn, build, and earn credentials anyone can check.
            </p>
          </div>
          {COLUMNS.map((col) => (
            <div key={col.title}>
              <div className="mb-3 text-sm font-extrabold">{col.title}</div>
              <ul className="space-y-2.5 text-sm text-white/80">
                {col.links.filter(([, href]) => hasBlog || href !== "/blog").map(([label, href]) => (
                  <li key={label}>
                    <Link href={href} className="transition-colors hover:text-white">
                      {label}
                    </Link>
                  </li>
                ))}
                {col.extra}
              </ul>
            </div>
          ))}
        </div>

        <div className="space-y-1 border-t border-white/15 py-6 text-sm text-white/80">
          <p>
            Company: <CompanyDetail details={company} field="sellerLegalName" /> · CIN:{" "}
            <CompanyDetail details={company} field="sellerCin" />
          </p>
          <p>
            Registered office: <CompanyDetail details={company} field="sellerAddress" />
          </p>
          <p>
            Support: <CompanyDetail details={company} field="sellerEmail" /> ·{" "}
            <CompanyDetail details={company} field="sellerPhone" />,{" "}
            <CompanyDetail details={company} field="supportLandline" />
          </p>
          <p>
            Grievance officer: <CompanyDetail details={company} field="grievanceOfficerName" /> ·{" "}
            <CompanyDetail details={company} field="grievanceEmail" /> ·{" "}
            <CompanyDetail details={company} field="grievancePhone" />,{" "}
            <CompanyDetail details={company} field="grievanceLandline" />
          </p>
        </div>

        {/* Bottom bar */}
        <div className="flex flex-col gap-2 border-t border-white/15 py-6 text-sm text-white/75 md:flex-row md:items-center md:justify-between">
          <p>
            © {year} {BRAND.name} · {BRAND.tagline}
          </p>
          <p>Made in India 🇮🇳</p>
        </div>
      </div>
    </footer>
  );
}
