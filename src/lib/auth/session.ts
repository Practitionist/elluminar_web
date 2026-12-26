import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import type { OrgType, PlatformRole } from "@/generated/prisma/enums";
import { auth } from "@/lib/auth";
import { hasOrgRole, type OrgRole, isPlatformAdmin as isAdminRole } from "@/lib/auth/roles";
import {
  canAccessTenantType,
  ORG_TENANT_TYPES,
  STUDIO_TENANT_TYPES,
  tenantHomePath,
  tenantStatusDenial,
} from "@/lib/auth/tenant-access";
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

/** Request-scoped session lookup (deduped across a render pass). */
export const getSession = cache(async () => {
  if (DEV_AUTH_BYPASS) {
    const dev = await devBypassSession();
    if (dev) return dev;
  }
  return auth.api.getSession({ headers: await headers() });
});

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

/** Platform staff gate (User.role via the admin plugin). */
export async function requirePlatformRole(...roles: PlatformRole[]) {
  const session = await requireUser();
  const role = session.user.role;
  if (!roles.some((r) => r === role)) redirect("/");
  return session;
}

export const requirePlatformAdmin = () => requirePlatformRole("ADMIN");

type Session = NonNullable<Awaited<ReturnType<typeof getSession>>>;

export type TenantAccessOptions = {
  allowedRoles?: readonly OrgRole[];
  allowedTypes?: readonly OrgType[];
  /** The capability needs a platform-approved tenant (selling, publishing, payouts). */
  requireApproved?: boolean;
};

export type TenantDenial =
  /** No such tenant, or the caller is not a member. Indistinguishable on purpose. */
  | "not-found"
  /** Member, but this tenant type does not use this surface. */
  | "wrong-surface"
  /** Tenant is suspended or closed. */
  | "inactive"
  /** Tenant is still awaiting approval and the capability needs it. */
  | "not-approved"
  /** Member without one of the required roles. */
  | "role";

/**
 * The tenant authorization decision, with no side effect. Pages turn a denial
 * into a redirect (`requireTenantMember`); server actions turn it into an
 * error (`tenantActionClient`). One decision, so the two cannot drift.
 *
 * `allowedTypes` is what keeps surfaces apart: membership and org role are
 * identical across tenant types, so without it a UNIVERSITY owner can open the
 * creator studio and author marketplace courses.
 */
export async function resolveTenantAccess(
  session: Session,
  tenantSlug: string,
  opts: TenantAccessOptions = {},
) {
  const tenant = await db.organization.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return { ok: false as const, reason: "not-found" as TenantDenial, tenant: null };
  const membership = await db.membership.findUnique({
    where: {
      organizationId_userId: { organizationId: tenant.id, userId: session.user.id },
      status: "ACTIVE",
    },
  });
  const isPlatformAdmin = isAdminRole(session.user.role);
  const deny = (reason: TenantDenial) => ({ ok: false as const, reason, tenant });

  // Membership is checked first on purpose: a non-member must never learn
  // anything about this tenant, including which surface or state it is in.
  if (!membership && !isPlatformAdmin) return deny("not-found");
  if (
    !canAccessTenantType({
      tenantType: tenant.type,
      allowedTypes: opts.allowedTypes,
      isPlatformAdmin,
    })
  ) {
    return deny("wrong-surface");
  }
  const statusDenial = tenantStatusDenial({
    status: tenant.status,
    requireApproved: opts.requireApproved,
    isPlatformAdmin,
  });
  if (statusDenial) return deny(statusDenial);
  if (
    membership &&
    opts.allowedRoles &&
    !hasOrgRole(membership.role, opts.allowedRoles) &&
    !isPlatformAdmin
  ) {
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
  allowedRoles?: readonly OrgRole[],
  allowedTypes?: readonly OrgType[],
  opts: Pick<TenantAccessOptions, "requireApproved"> = {},
) {
  const session = await requireUser();
  const access = await resolveTenantAccess(session, tenantSlug, {
    allowedRoles,
    allowedTypes,
    ...opts,
  });
  if (access.ok) return { session, tenant: access.tenant, membership: access.membership };

  switch (access.reason) {
    case "not-found":
      redirect("/studio");
    // A switched-off tenant has no home to fall back to; /studio would bounce
    // a single-tenant owner straight back here.
    case "inactive":
      redirect("/learn");
    // Wrong surface, missing role, or awaiting approval: back to the tenant's
    // own home rather than a hardcoded /studio, which would bounce an
    // under-privileged org member through a denied surface.
    default:
      redirect(tenantHomePath(tenantSlug, access.tenant!.type));
  }
}

/** Creator-studio gate (`/studio/**`) — CREATOR tenants only. */
export function requireStudioTenant(tenantSlug: string, allowedRoles?: readonly OrgRole[]) {
  return requireTenantMember(tenantSlug, allowedRoles, STUDIO_TENANT_TYPES);
}

/** Org-portal gate (`/org/**`) — ENTERPRISE/UNIVERSITY tenants only. */
export function requireOrgTenant(tenantSlug: string, allowedRoles?: readonly OrgRole[]) {
  return requireTenantMember(tenantSlug, allowedRoles, ORG_TENANT_TYPES);
}
