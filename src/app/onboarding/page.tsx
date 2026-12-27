import Link from "next/link";

import { SectionEyebrow } from "@/components/shared";
import { BRAND } from "@/lib/brand";
import { requireUser } from "@/lib/auth/session";
import { tenantHomePath } from "@/lib/auth/tenant-access";
import { db } from "@/lib/db";

import { OrganizationApplicationForm } from "./organization-application-form";

export const metadata = { title: "Create your organisation" };

export default async function OnboardingPage() {
  const session = await requireUser("/onboarding");

  // Belonging to one, as a student of a college for example, doesn't stop anyone from opening their own.
  // How many one person may own is limited when they apply (`createOrganizationWithOwner`).
  const organizations = await db.organization.findMany({
    where: { memberships: { some: { userId: session.user.id, status: "ACTIVE" } } },
    orderBy: { displayName: "asc" },
    select: { id: true, slug: true, displayName: true, sellStatus: true },
  });

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-16">
      <SectionEyebrow tone="primary">Get started</SectionEyebrow>
      <h1 className="mt-4 font-display text-3xl font-medium tracking-tight sm:text-4xl">
        Bring your organisation to {BRAND.name}
      </h1>
      <p className="mt-3 text-muted-foreground">
        Instructors and authors get a studio with a storefront. Companies and
        colleges get licensing, rosters, programs, and reporting — all on
        the same account you already have.
      </p>
      {organizations.length > 0 ? (
        <div className="mt-6 rounded-2xl border border-border bg-card p-5 text-sm">
          <p>
            You already belong to the organisations below. What you create here is a new one of
            your own, separate from them.
          </p>
          <ul className="mt-2 space-y-1">
            {organizations.map((organization) => (
              <li key={organization.id}>
                <Link href={tenantHomePath(organization)} className="font-bold hover:underline">
                  {organization.displayName}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="mt-8">
        <OrganizationApplicationForm />
      </div>
    </div>
  );
}
