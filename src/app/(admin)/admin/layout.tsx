import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import type { NavSection } from "@/components/dashboard/types";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { TWO_FACTOR_SETUP_PATH } from "@/lib/auth/two-factor";
import { BRAND } from "@/lib/brand";
import { menuNumbers, staffWork } from "@/lib/staff-work";
import { getAccessibleSurfaces, toShellUser } from "@/lib/nav/surfaces";

const NAV: NavSection[] = [
  {
    items: [
      { href: "/admin", label: "Dashboard", icon: "gauge", exact: true },
      { href: "/admin/numbers", label: "Numbers", icon: "reports" },
      { href: "/admin/tenants", label: "Organisation approvals", icon: "tenants" },
      { href: "/admin/mentors", label: "Mentors", icon: "mentor" },
      { href: "/admin/projects", label: "Projects & mentors", icon: "projects" },
      { href: "/admin/moderation", label: "Moderation", icon: "moderation" },
      { href: "/admin/reviews", label: "Reviews", icon: "ratings" },
      { href: "/admin/portfolios", label: "Portfolios", icon: "roster" },
      { href: "/admin/complaints", label: "Complaints", icon: "complaints" },
      { href: "/admin/accounts", label: "Accounts", icon: "members" },
      { href: "/admin/privacy", label: "Personal data", icon: "profile" },
      { href: "/admin/chats", label: "Chats", icon: "messages" },
    ],
  },
  {
    label: "Commerce",
    items: [
      { href: "/admin/orders", label: "Orders", icon: "orders" },
      { href: "/admin/refunds", label: "Refunds", icon: "refunds" },
      { href: "/admin/disputes", label: "Disputes", icon: "disputes" },
      { href: "/admin/payouts", label: "Payouts", icon: "payouts" },
      { href: "/admin/coupons", label: "Coupons", icon: "coupons" },
      { href: "/admin/payment-messages", label: "Failed payment messages", icon: "notifications" },
    ],
  },
  {
    label: "Organisations",
    items: [
      { href: "/admin/licenses", label: "Contracts", icon: "licenses" },
      { href: "/admin/company", label: "Company details", icon: "settings" },
      { href: "/admin/flags", label: "Feature flags", icon: "flags" },
    ],
  },
  {
    label: "Your account",
    items: [{ href: TWO_FACTOR_SETUP_PATH, label: "Two-factor", icon: "settings" }],
  },
];

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requirePlatformAdmin();
  const [surfaces, work] = await Promise.all([getAccessibleSurfaces(session), staffWork()]);
  const numbers = menuNumbers(work);
  return (
    <DashboardShell
      brand={{ label: "Platform admin", sublabel: BRAND.name, href: "/admin" }}
      nav={NAV.map((section) => ({
        ...section,
        items: section.items.map((item) => ({ ...item, badge: numbers.get(item.href) })),
      }))}
      surfaces={surfaces}
      user={toShellUser(session.user)}
    >
      {children}
    </DashboardShell>
  );
}
