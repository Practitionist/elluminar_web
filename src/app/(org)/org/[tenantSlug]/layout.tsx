import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import type { NavItem, NavSection } from "@/components/dashboard/types";
import { Pill } from "@/components/shared";
import { type RightOn, roleMay } from "@/lib/auth/permissions";
import { requireOrgTenant } from "@/lib/auth/session";
import { buyingStatus, canBuy } from "@/lib/auth/tenant-access";
import { tenantLabels } from "@/lib/enterprise/labels";
import { getAccessibleSurfaces, toShellUser } from "@/lib/nav/surfaces";

export default async function OrgPortalLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  // requireOrgTenant enforces the buying side and the platform-admin
  // override, the same rule as every /org page.
  const { session, tenant, membership } = await requireOrgTenant(tenantSlug);

  const labels = tenantLabels(tenant.type);
  // Each entry names the right its page asks for. (No membership here means platform staff.)
  const forRight = (right: RightOn<"buy">, item: NavItem): NavItem[] =>
    !membership || roleMay(membership.role, right) ? [item] : [];
  const base = `/org/${tenantSlug}`;
  const surfaces = await getAccessibleSurfaces(session);

  const nav: NavSection[] = [
    {
      items: [
        { href: base, label: "Overview", icon: "overview", exact: true },
        ...forRight("portal.view", { href: `${base}/licenses`, label: "Contracts", icon: "licenses" }),
        ...forRight("portal.view", { href: `${base}/roster`, label: labels.members, icon: "roster" }),
        ...forRight("portal.view", { href: `${base}/programs`, label: "Programs", icon: "programs" }),
        ...forRight("reports.view", { href: `${base}/reports`, label: "Reports", icon: "reports" }),
        ...forRight("billing.view", { href: `${base}/settings`, label: "Settings", icon: "settings" }),
      ],
    },
    {
      label: "Public",
      items: [
        { href: `/c/${tenantSlug}`, label: "Public page", icon: "storefront" },
      ],
    },
  ];

  return (
    <DashboardShell
      brand={{
        label: tenant.displayName,
        sublabel: `${labels.org} portal`,
        href: base,
      }}
      nav={nav}
      surfaces={surfaces}
      user={toShellUser(session.user)}
    >
      {!canBuy(tenant) ? (
        <div className="mb-5 flex items-center gap-2 rounded-xl border border-distinction/20 bg-distinction-subtle px-4 py-2.5 text-sm text-distinction-subtle-foreground">
          <Pill tone="distinction" className="px-2 py-0.5 text-[10px]">
            {buyingStatus(tenant).toLowerCase()}
          </Pill>
          Your {labels.org.toLowerCase()} is under review — licensing and
          programs unlock on approval.
        </div>
      ) : null}
      {children}
    </DashboardShell>
  );
}
