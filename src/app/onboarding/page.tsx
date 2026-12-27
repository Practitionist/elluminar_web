import Link from "next/link";

import { Pill, SectionEyebrow } from "@/components/shared";
import { type Application, mentorApplication, organizationApplication } from "@/lib/applications";
import { env } from "@/env";
import { BRAND } from "@/lib/brand";
import { roleMay } from "@/lib/auth/permissions";
import { requireUser } from "@/lib/auth/session";
import { tenantHomePath } from "@/lib/auth/tenant-access";
import { db } from "@/lib/db";

import { OrganizationApplicationForm } from "./organization-application-form";

export const metadata = { title: "Create your organisation" };

export default async function OnboardingPage() {
  const session = await requireUser("/onboarding");
  const userId = session.user.id;

  // Belonging to one, as a student of a college for example, doesn't stop anyone from opening their own.
  // How many one person may own is limited when they apply (`createOrganizationWithOwner`).
  const [organizations, mentor] = await Promise.all([
    db.organization.findMany({
      where: { memberships: { some: { userId, status: "ACTIVE" } } },
      orderBy: { displayName: "asc" },
      select: {
        id: true,
        slug: true,
        displayName: true,
        status: true,
        sellStatus: true,
        buyStatus: true,
        memberships: { where: { userId }, select: { role: true } },
        decisions: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { reason: true } },
      },
    }),
    db.mentorProfile.findUnique({ where: { userId }, select: { status: true, decisionReason: true } }),
  ]);
  const owns = (o: (typeof organizations)[number]) => roleMay(o.memberships[0]?.role, "application.view");
  const own = organizations.filter(owns);
  const others = organizations.filter((o) => !owns(o));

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
      {own.length > 0 || mentor ? (
        <section className="mt-6 rounded-2xl border border-border bg-card p-5 text-sm">
          <h2 className="text-base font-extrabold">Your applications</h2>
          <ul className="mt-3 space-y-4">
            {own.map((organization) => (
              <ApplicationRow
                key={organization.id}
                name={organization.displayName}
                href={tenantHomePath(organization)}
                application={organizationApplication(organization)}
                reason={organization.decisions[0]?.reason}
              />
            ))}
            {mentor ? (
              <ApplicationRow
                name="Mentor"
                href="/mentor"
                application={mentorApplication(mentor.status, mentor.decisionReason)}
              />
            ) : null}
          </ul>
        </section>
      ) : null}
      {others.length > 0 ? (
        <div className="mt-6 rounded-2xl border border-border bg-card p-5 text-sm">
          <p>
            You already belong to the organisations below. What you create here is a new one of
            your own, separate from them.
          </p>
          <ul className="mt-2 space-y-1">
            {others.map((organization) => (
              <li key={organization.id}>
                <Link href={tenantHomePath(organization)} className="font-bold hover:underline">
                  {organization.displayName}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {mentor ? null : (
        <p className="mt-6 text-sm text-muted-foreground">
          Would you rather review students&apos; projects?{" "}
          <Link href="/mentor" className="font-bold text-primary hover:underline">
            Apply as a mentor
          </Link>
        </p>
      )}
      <div className="mt-8">
        <OrganizationApplicationForm siteHost={new URL(env.NEXT_PUBLIC_APP_URL).host} />
      </div>
    </div>
  );
}

function ApplicationRow({
  name,
  href,
  application,
  reason,
}: {
  name: string;
  href: string;
  application: Application;
  /** What staff wrote with the last decision, when it was a refusal. */
  reason?: string | null;
}) {
  // The guards send its owner back here, so there is nothing to open.
  const closed = application.label === "Not open";
  return (
    <li>
      <div className="flex flex-wrap items-center gap-2">
        {closed ? (
          <span className="font-bold">{name}</span>
        ) : (
          <Link href={href} className="font-bold hover:underline">
            {name}
          </Link>
        )}
        <Pill tone={application.tone}>{application.label}</Pill>
      </div>
      {closed && reason ? <p className="mt-1 break-words whitespace-pre-line">Why: {reason}</p> : null}
      <p className="mt-1 text-muted-foreground">
        {application.next}{" "}
        {application.tone === "neutral" ? (
          <Link href="/contact" className="font-bold text-primary hover:underline">
            Contact us
          </Link>
        ) : null}
      </p>
    </li>
  );
}
