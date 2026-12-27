import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import type { NavItem, NavSection } from "@/components/dashboard/types";
import { Pill } from "@/components/shared";
import { canGrade, type RightOn, roleMay } from "@/lib/auth/permissions";
import { isPlatformAdmin as isAdminRole } from "@/lib/auth/roles";
import { requireStudioTenant } from "@/lib/auth/session";
import { canSell, sellingStatus } from "@/lib/auth/tenant-access";
import { chatProvider } from "@/lib/chat/current";
import { db } from "@/lib/db";
import { getAccessibleSurfaces, toShellUser } from "@/lib/nav/surfaces";

export default async function StudioTenantLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { session, tenant, membership } = await requireStudioTenant(tenantSlug);
  const surfaces = await getAccessibleSurfaces(session);
  const messages = (await chatProvider()) !== null;
  const base = `/studio/${tenantSlug}`;

  // Each entry names the right its page asks for, so nobody is offered a page that sends them back.
  const viewer = {
    membershipRole: membership?.role,
    isPlatformAdmin: isAdminRole(session.user.role),
  };
  const forRight = (right: RightOn<"sell">, item: NavItem): NavItem[] =>
    viewer.isPlatformAdmin || roleMay(viewer.membershipRole, right) ? [item] : [];
  const pendingSubmissions = canGrade(viewer)
    ? await db.assignmentSubmission.count({
        where: {
          status: { in: ["SUBMITTED", "RESUBMIT_REQUESTED"] },
          assignment: { organizationId: tenant.id },
        },
      })
    : 0;

  const nav: NavSection[] = [
    {
      items: [
        { href: base, label: "Overview", icon: "overview", exact: true },
        ...forRight("content.edit", { href: `${base}/courses`, label: "Courses", icon: "courses" }),
        ...forRight("content.edit", { href: `${base}/projects`, label: "Projects", icon: "projects" }),
        ...forRight("work.grade", {
          href: `${base}/grading`,
          label: "Grading",
          icon: "reviews",
          badge: pendingSubmissions > 0 ? pendingSubmissions : undefined,
        }),
        ...forRight("students.teach", { href: `${base}/cohorts`, label: "Cohorts", icon: "cohorts" }),
        ...(messages
          ? forRight("students.teach", { href: `${base}/messages`, label: "Messages", icon: "messages" })
          : []),
        ...forRight("reviews.answer", { href: `${base}/reviews`, label: "Reviews", icon: "ratings" }),
        ...forRight("coupons.view", { href: `${base}/coupons`, label: "Coupons", icon: "coupons" }),
        ...forRight("earnings.view", { href: `${base}/earnings`, label: "Earnings", icon: "earnings" }),
        ...forRight("team.view", { href: `${base}/members`, label: "Team", icon: "members" }),
        ...forRight("studio.edit", { href: `${base}/settings`, label: "Settings", icon: "settings" }),
      ],
    },
    {
      label: "Public",
      items: [
        {
          href: `/c/${tenantSlug}`,
          label: "View storefront",
          icon: "storefront",
        },
      ],
    },
  ];

  return (
    <DashboardShell
      brand={{
        label: tenant.displayName,
        sublabel: "Studio",
        href: base,
      }}
      nav={nav}
      surfaces={surfaces}
      user={toShellUser(session.user)}
    >
      {!canSell(tenant) ? (
        <div className="mb-5 flex items-center gap-2 rounded-xl border border-distinction/20 bg-distinction-subtle px-4 py-2.5 text-sm text-distinction-subtle-foreground">
          <Pill tone="distinction" className="px-2 py-0.5 text-[10px]">
            {sellingStatus(tenant).toLowerCase()}
          </Pill>
          Your studio is under review — you can create content now; publishing
          unlocks on approval.
        </div>
      ) : null}
      {children}
    </DashboardShell>
  );
}
