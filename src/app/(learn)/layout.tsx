import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import type { NavSection } from "@/components/dashboard/types";
import { requireUser } from "@/lib/auth/session";
import { BRAND } from "@/lib/brand";
import { chatProvider } from "@/lib/chat/current";
import { learnMenuFacts } from "@/lib/nav/learn-menu";
import { getAccessibleSurfaces, toShellUser } from "@/lib/nav/surfaces";
import { portfoliosOn } from "@/lib/portfolio/switch";

const nav = (
  messages: boolean,
  portfolio: boolean,
  has: Awaited<ReturnType<typeof learnMenuFacts>>,
): NavSection[] => [
  {
    items: [
      { href: "/learn", label: "Home", icon: "home", exact: true },
      { href: "/learn/courses", label: "My courses", icon: "courses" },
      { href: "/learn/classes", label: "Live classes", icon: "cohorts" },
      { href: "/learn/projects", label: "My projects", icon: "projects" },
      { href: "/learn/certificates", label: "My certificates", icon: "career" },
      ...(messages ? [{ href: "/learn/messages", label: "Messages", icon: "messages" }] : []),
      ...(has.programs ? [{ href: "/learn/programs", label: "My programs", icon: "programs" }] : []),
      ...(portfolio ? [{ href: "/learn/portfolio", label: "Your portfolio", icon: "profile" }] : []),
      { href: "/learn/reviews", label: "Your reviews", icon: "ratings" },
      ...(has.community ? [{ href: "/learn/community", label: "Community", icon: "community" }] : []),
      ...(has.orgBenefits ? [{ href: "/learn/org", label: "Org benefits", icon: "org" }] : []),
      { href: "/learn/orders", label: "Orders", icon: "orders" },
      {
        href: "/learn/notifications",
        label: "Notifications",
        icon: "notifications",
      },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/account", label: "Settings", icon: "settings" },
      { href: "/billing", label: "Billing", icon: "billing" },
      { href: "/courses", label: "Browse catalog", icon: "library" },
    ],
  },
];

export default async function LearnGroupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireUser("/learn");
  const surfaces = await getAccessibleSurfaces(session);
  const messages = (await chatProvider()) !== null;
  return (
    <DashboardShell
      brand={{ label: BRAND.name, sublabel: "Learning", href: "/learn" }}
      nav={nav(messages, await portfoliosOn(), await learnMenuFacts(session.user.id))}
      surfaces={surfaces}
      user={toShellUser(session.user)}
    >
      {children}
    </DashboardShell>
  );
}
