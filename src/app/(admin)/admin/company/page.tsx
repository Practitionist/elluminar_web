import Link from "next/link";

import { requirePlatformAdmin } from "@/lib/auth/session";
import {
  COMPANY_FIELD_NAMES,
  darkPatternCheckIsCurrent,
  missingCompanyDetails,
} from "@/lib/company-fields";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import { getPaymentProvider } from "@/lib/payments";

import { CompanyForm } from "./company-form";
import { DarkPatternCheckButton } from "./dark-pattern-check-button";

export const metadata = { title: "Company details" };

export default async function AdminCompanyPage() {
  await requirePlatformAdmin();
  const settings = await db.platformSettings.findUnique({ where: { id: 1 } });
  const missing = missingCompanyDetails(settings);
  const live = getPaymentProvider().mode() === "LIVE";
  const checkedAt = settings?.darkPatternCheckedAt ?? null;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Company details
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Shown to everyone on the contact page, in the footer and on the legal pages. The first six
          are also printed on every new invoice; invoices already issued keep what they say.
        </p>
      </div>

      <div
        role="status"
        className={`rounded-2xl border p-4 text-sm ${missing.length > 0 ? "border-destructive" : "border-border"}`}
      >
        {missing.length > 0 ? (
          <>
            <p className="font-semibold">
              {live
                ? "Live payments are refused until these are filled in:"
                : "Live payments will be refused until these are filled in. Test payments work without them:"}
            </p>
            <ul className="mt-1 list-disc pl-5">
              {missing.map((label) => (
                <li key={label}>{label}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="font-semibold">Everything is filled in. It does not hold up live payments.</p>
        )}
      </div>

      <CompanyForm
        defaults={Object.fromEntries(
          COMPANY_FIELD_NAMES.map((field) => [field, settings?.[field] ?? ""]),
        )}
      />

      <section className="space-y-3 rounded-2xl border border-border bg-card p-5 text-sm">
        <h2 className="text-base font-extrabold">Yearly check for misleading design</h2>
        <p className="text-muted-foreground">
          The law asks for one a year from 1 January 2027, with its result shown on the site. Go
          through every screen with the list in docs/product/03-dark-pattern-self-check.md. Record it
          only when you found nothing, or have fixed what you found.
        </p>
        <p className="font-semibold">
          {checkedAt
            ? `Last recorded on ${formatIstDate(checkedAt)}${darkPatternCheckIsCurrent(checkedAt, new Date()) ? "." : ", more than a year ago. The site no longer shows it."}`
            : "Not recorded yet, so the site shows nothing."}
        </p>
        <DarkPatternCheckButton />
      </section>

      <p className="text-sm text-muted-foreground">
        See them as visitors do on the{" "}
        <Link href="/contact" className="underline underline-offset-4">
          contact page
        </Link>
        .
      </p>
    </div>
  );
}
