import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import type { PlatformRole } from "@/generated/prisma/enums";
import { auth } from "@/lib/auth";
import { isStaffRole } from "@/lib/auth/admin-access";
import { type Right, RIGHTS, type RightOn, roleMay } from "@/lib/auth/permissions";
import { isPlatformAdmin as isAdminRole } from "@/lib/auth/roles";
import { type OrgSide, tenantDenial, tenantHomePath } from "@/lib/auth/tenant-access";
import { TWO_FACTOR_PATH, TWO_FACTOR_SETUP_PATH, twoFactorStep } from "@/lib/auth/two-factor";
import { confirmAgeHref, hasConfirmedAdulthood, NEXT_PATH_HEADER } from "@/lib/consent/gate";
import { db } from "@/lib/db";

/**
 * DEV-ONLY escape hatch: when `DEV_DISABLE_AUTH=true` (and NOT production),
 * every session resolves to a seeded user with role forced to ADMIN, so all
 * guards pass and the entire UI is browsable without signing in. Impersonates
 * `DEV_AUTH_EMAIL` if set, else the oldest seeded user. Never active in prod.
 */
const DEV_AUTH_BYPASS =
  process.env.NODE_ENV !== "production" && process.env.DEV_DISABLE_AUTH === "true";

async function devBypassSession() {
  const email = process.env.DEV_AUTH_EMAIL;
  const user = email
    ? await db.user.findFirst({ where: { email } })
    : await db.user.findFirst({ orderBy: { createdAt: "asc" } });
  if (!user) return null;
  const now = new Date();
  return {
    session: {
      id: "dev-bypass",
      token: "dev-bypass",
      userId: user.id,
      expiresAt: new Date(now.getTime() + 86_400_000),
      createdAt: now,
      updatedAt: now,
      ipAddress: null,
      userAgent: null,
    },
    user: { ...user, role: "ADMIN" },
  } as unknown as Awaited<ReturnType<typeof auth.api.getSession>>;
}

/**
 * Request-scoped session lookup (deduped across a render pass).
 *
 * Staff have their role here only when two-factor is set up and this session has passed it. Until
 * then `user.role` reads USER, so every check of it, on a page or in an action, treats them as an
 * ordinary person, and `staff` says who they are and what is missing. Read sessions through this
 * function only: `auth.api.getSession` gives the role without that proof.
 */
export const getSession = cache(async () => {
  if (DEV_AUTH_BYPASS) {
    const dev = await devBypassSession();
    if (dev) return { ...dev, staff: null };
  }
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const role = session.user.role;
  if (!isStaffRole(role)) return { ...session, staff: null };
  const missing = await twoFactorStep(session.user.id, session.session.id);
  return {
    ...session,
    user: missing ? { ...session.user, role: "USER" } : session.user,
    staff: { role, missing },
  };
});

/**
 * Who is signed in, for a request that a page makes by itself. `getSession` counts as activity, and a tab left open would
 * then keep its session alive for good. Says nothing about what the person may do.
 */
export async function signedInUserId(): Promise<string | null> {
  const session = await auth.api.getSession({
    headers: await headers(),
    query: { disableRefresh: true },
  });
  return session?.user.id ?? null;
}

/**
 * A signed-in person who has confirmed being 18 or older. Without the confirmation they are sent to
 * the one-time gate, which brings them back. Every page guard goes through here; only the gate
 * itself and sign-out work from a bare session.
 */
export async function requireUser(redirectTo?: string) {
  const session = await getSession();
  if (!session) {
    const target = redirectTo ? `/sign-in?next=${encodeURIComponent(redirectTo)}` : "/sign-in";
    redirect(target);
  }
  if (!hasConfirmedAdulthood(session.user)) {
    redirect(confirmAgeHref((await headers()).get(NEXT_PATH_HEADER) ?? redirectTo));
  }
  return session;
}

/** Platform staff gate (User.role via the admin plugin). Sends staff to finish two-factor first. */
export async function requirePlatformRole(...roles: PlatformRole[]) {
  const session = await requireUser();
  const { staff } = session;
  if (staff?.missing && roles.includes(staff.role)) {
    if (staff.missing === "setup") redirect(TWO_FACTOR_SETUP_PATH);
    const next = (await headers()).get(NEXT_PATH_HEADER) ?? "/admin";
    redirect(`${TWO_FACTOR_PATH}?next=${encodeURIComponent(next)}`);
  }
  const role = session.user.role;
  if (!roles.some((r) => r === role)) redirect("/");
  return session;
}

export const requirePlatformAdmin = () => requirePlatformRole("ADMIN");

type Session = NonNullable<Awaited<ReturnType<typeof getSession>>>;

export type TenantAccessOptions = {
  /** What the caller is about to do (`lib/auth/permissions`): it brings its side, roles and approval. */
  right?: Right;
  /** The side this surface works for, for a page whose right belongs to both sides or that has none. */
  side?: OrgSide;
};

export type TenantDenial =
  /** No such tenant, or the caller is not a member. Indistinguishable on purpose. */
  | "not-found"
  /** Member, but this tenant does not have the side this surface works for. */
  | "wrong-surface"
  /** Tenant, or its side, is suspended or closed. */
  | "inactive"
  /** Tenant is still awaiting approval and the capability needs it. */
  | "not-approved"
  /** Member whose role does not have the right. */
  | "role";

/**
 * The tenant authorization decision, with no side effect. Pages turn a denial
 * into a redirect (`requireTenantMember`); server actions turn it into an
 * error (`tenantActionClient`). One decision, so the two cannot drift.
 *
 * `side` is what keeps surfaces apart: membership and org role are identical
 * for buyers and sellers, so without it a college's owner can open the creator
 * studio and author marketplace courses.
 */
export async function resolveTenantAccess(
  session: Session,
  tenantSlug: string,
  opts: TenantAccessOptions = {},
) {
  const tenant = await db.organization.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) {
    return { ok: false as const, reason: "not-found" as TenantDenial, tenant: null, membership: null };
  }
  const membership = await db.membership.findUnique({
    where: {
      organizationId_userId: { organizationId: tenant.id, userId: session.user.id },
      status: "ACTIVE",
    },
  });
  const isPlatformAdmin = isAdminRole(session.user.role);
  const deny = (reason: TenantDenial) => ({ ok: false as const, reason, tenant, membership });

  // Membership is checked first on purpose: a non-member must never learn
  // anything about this tenant, including which surface or state it is in.
  if (!membership && !isPlatformAdmin) return deny("not-found");
  const spec = opts.right && RIGHTS[opts.right];
  const denial = tenantDenial({
    org: tenant,
    side: opts.side ?? (spec && spec.side !== "whole" ? spec.side : undefined),
    requireApproved: spec?.approval,
    isPlatformAdmin,
  });
  if (denial) return deny(denial);
  if (membership && opts.right && !roleMay(membership.role, opts.right) && !isPlatformAdmin) {
    return deny("role");
  }
  return { ok: true as const, tenant, membership };
}

/**
 * Tenant gate for pages and layouts: resolves the tenant by slug and redirects
 * unless the current user may use it. Prefer the `requireStudioTenant` /
 * `requireOrgTenant` wrappers below so a new page cannot forget the surface
 * constraint.
 */
export async function requireTenantMember(
  tenantSlug: string,
  right: Right | undefined,
  side: OrgSide,
) {
  const session = await requireUser();
  const access = await resolveTenantAccess(session, tenantSlug, { right, side });
  if (access.ok) return { session, tenant: access.tenant, membership: access.membership };

  switch (access.reason) {
    case "not-found":
      redirect("/studio");
    // A switched-off tenant has no home to fall back to; /studio would bounce
    // a single-tenant owner straight back here. Its owner reads there what it means.
    case "inactive":
      redirect(roleMay(access.membership?.role, "application.view") ? "/onboarding" : "/learn");
    // Wrong surface, missing role, or awaiting approval: back to the tenant's
    // own home rather than a hardcoded /studio, which would bounce an
    // under-privileged org member through a denied surface.
    default:
      redirect(tenantHomePath(access.tenant!));
  }
}

/**
 * Creator-studio gate (`/studio/**`) — organizations that sell. Only the layout, and an overview that checks
 * its right itself, leave the right out.
 */
export function requireStudioTenant(tenantSlug: string, right?: RightOn<"sell">) {
  return requireTenantMember(tenantSlug, right, "sell");
}

/** Org-portal gate (`/org/**`) — organizations that buy. The right is left out as in `requireStudioTenant`. */
export function requireOrgTenant(tenantSlug: string, right?: RightOn<"buy">) {
  return requireTenantMember(tenantSlug, right, "buy");
}
