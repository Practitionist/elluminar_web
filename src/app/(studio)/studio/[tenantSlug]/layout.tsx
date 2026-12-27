import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import type { NavSection } from "@/components/dashboard/types";
import { Pill } from "@/components/shared";
import { canGrade , isPlatformAdmin as isAdminRole } from "@/lib/auth/roles";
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

  // Grading queue is visible to content-team roles; badge = pending submissions.
  // Same predicate the grading action enforces, so nav and authority can't drift.
  const canGradeHere = canGrade({
    membershipRole: membership?.role,
    isPlatformAdmin: isAdminRole(session.user.role),
  });
  const pendingSubmissions = canGradeHere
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
        { href: `${base}/courses`, label: "Courses", icon: "courses" },
        { href: `${base}/projects`, label: "Projects", icon: "projects" },
        ...(canGradeHere
          ? [
              {
                href: `${base}/grading`,
                label: "Grading",
                icon: "reviews",
                badge: pendingSubmissions > 0 ? pendingSubmissions : undefined,
              },
            ]
          : []),
        { href: `${base}/cohorts`, label: "Cohorts", icon: "cohorts" },
        ...(messages ? [{ href: `${base}/messages`, label: "Messages", icon: "messages" }] : []),
        { href: `${base}/coupons`, label: "Coupons", icon: "coupons" },
        { href: `${base}/earnings`, label: "Earnings", icon: "earnings" },
        { href: `${base}/members`, label: "Team", icon: "members" },
        { href: `${base}/settings`, label: "Settings", icon: "settings" },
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
