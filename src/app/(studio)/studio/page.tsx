import { isPlatformAdmin as isAdminRole, ORGANIZATION_ROLE_LABEL } from "@/lib/auth/roles";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Pill } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { canSell, isSeller, sellingStatus, tenantHomePath } from "@/lib/auth/tenant-access";
import { db } from "@/lib/db";

export const metadata = { title: "Studio" };

export default async function StudioIndexPage() {
  const session = await requireUser("/studio");

  const memberships = await db.membership.findMany({
    where: { userId: session.user.id, status: "ACTIVE" },
    select: {
      role: true,
      organization: { select: { slug: true, displayName: true, status: true, sellStatus: true } },
    },
  });
  const tenants = memberships.map((m) => ({ role: m.role, tenant: m.organization }));

  // The studio switcher only offers organizations that sell, so an org-only member
  // is never bounced into a studio by the single-tenant shortcut.
  const isPlatformAdmin = isAdminRole(session.user.role);
  const creatorTenants = tenants.filter((t) => isPlatformAdmin || isSeller(t.tenant));

  if (creatorTenants.length === 0) {
    // No studio of their own: send org members to their portal, everyone else
    // to onboarding, rather than dead-ending on an empty studio.
    const elsewhere = tenants[0];
    redirect(elsewhere ? tenantHomePath(elsewhere.tenant) : "/onboarding");
  }
  if (creatorTenants.length === 1) redirect(`/studio/${creatorTenants[0].tenant.slug}`);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-16">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
        Your studios
      </h1>
      <div className="mt-6 grid gap-4">
        {creatorTenants.map(({ role, tenant }) => (
          <Link
            key={tenant.slug}
            href={`/studio/${tenant.slug}`}
            className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5 transition-colors hover:bg-muted/50"
          >
            <div>
              <div className="text-base font-extrabold">{tenant.displayName}</div>
              <div className="mt-1 text-xs font-semibold text-muted-foreground">
                /c/{tenant.slug}
              </div>
            </div>
            <div className="flex gap-2">
              <Pill tone="neutral">{ORGANIZATION_ROLE_LABEL[role]}</Pill>
              <Pill tone={canSell(tenant) ? "success" : "distinction"}>
                {sellingStatus(tenant).toLowerCase()}
              </Pill>
            </div>
          </Link>
        ))}
      </div>
      <Button
        render={<Link href="/onboarding" />}
        variant="outline"
        className="mt-6 rounded-full"
      >
        Create another studio
      </Button>
    </div>
  );
}
