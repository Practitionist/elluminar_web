import "server-only";

import { cache } from "react";

import type { ShellUser, Surface } from "@/components/dashboard/types";
import { hasOrgRole, isPlatformAdmin as isAdminRole } from "@/lib/auth/roles";
import { db } from "@/lib/db";

type SessionLike = {
  user: { id: string; role?: string | null };
  staff?: { role: string } | null;
};

/**
 * The set of dashboard surfaces a user can reach — powers the sidebar switcher
 * so no surface is orphaned. Platform admins see everything; others see only
 * the surfaces their memberships/role grant.
 */
export const getAccessibleSurfaces = cache(
  async (session: SessionLike): Promise<Surface[]> => {
    const userId = session.user.id;
    const isAdmin = isAdminRole(session.user.role);

    const surfaces: Surface[] = [
      { href: "/learn", label: "Learning", icon: "home" },
    ];

    const tenants = await db.organization.findMany({
      where: { memberships: { some: { userId, status: "ACTIVE" } } },
      select: {
        slug: true,
        type: true,
        memberships: { where: { userId, status: "ACTIVE" }, select: { role: true } },
      },
    });
    const hasCreator = tenants.some((t) => t.type === "CREATOR");
    let orgTenant: { slug: string } | undefined = tenants.find(
      (t) =>
        (t.type === "ENTERPRISE" || t.type === "UNIVERSITY") &&
        // Learners hold a plain membership; the portal is for the people who run it.
        hasOrgRole(t.memberships[0]?.role, ["OWNER", "ADMIN"]),
    );

    const mentor = await db.mentorProfile.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (hasCreator) {
      surfaces.push({ href: "/studio", label: "Creator studio", icon: "studio" });
    } else if (isAdmin) {
      const t = await db.organization.findFirst({
        where: { type: "CREATOR", status: "APPROVED" },
        select: { slug: true },
      });
      surfaces.push({
        href: t ? `/studio/${t.slug}` : "/studio",
        label: "Creator studio",
        icon: "studio",
      });
    }
    if (mentor || isAdmin)
      surfaces.push({ href: "/mentor", label: "Mentor desk", icon: "mentor" });

    if (!orgTenant && isAdmin) {
      orgTenant =
        (await db.organization.findFirst({
          where: {
            type: { in: ["ENTERPRISE", "UNIVERSITY"] },
            status: "APPROVED",
          },
          select: { slug: true, type: true },
        })) ?? undefined;
    }
    if (orgTenant)
      surfaces.push({
        href: `/org/${orgTenant.slug}`,
        label: "Org portal",
        icon: "org",
      });

    // Also before two-factor is passed: opening it is what asks for the code.
    if (isAdmin || isAdminRole(session.staff?.role))
      surfaces.push({ href: "/admin", label: "Platform admin", icon: "admin" });

    return surfaces;
  },
);

export function toShellUser(user: {
  name?: string | null;
  email?: string | null;
}): ShellUser {
  const name = user.name ?? null;
  const initials =
    (name ?? user.email ?? "?")
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "U";
  return { name, email: user.email ?? null, initials };
}
