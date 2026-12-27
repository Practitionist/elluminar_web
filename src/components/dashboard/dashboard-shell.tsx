import { ThemeToggle } from "@/components/theme-toggle";
import { getSession } from "@/lib/auth/session";
import { previewContextLabel } from "@/lib/deploy-context";
import { countUnread } from "@/lib/notices";

import { MobileNav } from "./mobile-nav";
import { SidebarContent } from "./sidebar-content";
import type { NavSection, ShellBrand, ShellUser, Surface } from "./types";
import { UnreadBell } from "./unread-bell";

export async function DashboardShell({
  brand,
  nav,
  surfaces,
  user,
  children,
}: {
  brand: ShellBrand;
  nav: NavSection[];
  surfaces: Surface[];
  user: ShellUser;
  children: React.ReactNode;
}) {
  // Mark non-production deploys, so a preview is never mistaken for production.
  const previewNotice = previewContextLabel();
  // Every layout that draws the shell has checked who is signed in.
  const session = await getSession();
  const unread = session && (await countUnread(session.user.id));

  return (
    <div className="flex min-h-screen bg-muted/30">
      <aside className="hidden w-60 shrink-0 border-r border-border bg-card md:block">
        <div className="sticky top-0 h-screen">
          <SidebarContent
            brand={brand}
            nav={nav}
            surfaces={surfaces}
            user={user}
          />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-card/80 px-4 backdrop-blur">
          <MobileNav brand={brand} nav={nav} surfaces={surfaces} user={user} />
          <span className="font-extrabold tracking-tight md:hidden">
            {brand.label}
          </span>
          <div className="flex-1" />
          <ThemeToggle />
          {unread ? <UnreadBell initial={unread} /> : null}
          <span className="inline-flex size-8 items-center justify-center rounded-full bg-primary-subtle text-xs font-extrabold text-primary-subtle-foreground">
            {user.initials}
          </span>
        </header>
        {previewNotice && (
          <p
            role="status"
            className="shrink-0 border-b border-distinction/30 bg-distinction-subtle px-4 py-1.5 text-center text-xs font-semibold text-distinction-subtle-foreground"
          >
            {previewNotice}
          </p>
        )}
        <main className="flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
