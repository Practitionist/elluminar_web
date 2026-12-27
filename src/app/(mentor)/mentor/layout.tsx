import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import type { NavSection } from "@/components/dashboard/types";
import { requireUser } from "@/lib/auth/session";
import { BRAND } from "@/lib/brand";
import { chatProvider } from "@/lib/chat/current";
import { getAccessibleSurfaces, toShellUser } from "@/lib/nav/surfaces";

const nav = (messages: boolean): NavSection[] => [
  {
    items: [
      { href: "/mentor", label: "Review queue", icon: "mentor", exact: true },
      ...(messages ? [{ href: "/mentor/messages", label: "Messages", icon: "messages" }] : []),
    ],
  },
];

export default async function MentorLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireUser("/mentor");
  const surfaces = await getAccessibleSurfaces(session);
  const messages = (await chatProvider()) !== null;
  return (
    <DashboardShell
      brand={{ label: BRAND.name, sublabel: "Mentor desk", href: "/mentor" }}
      nav={nav(messages)}
      surfaces={surfaces}
      user={toShellUser(session.user)}
    >
      {children}
    </DashboardShell>
  );
}
