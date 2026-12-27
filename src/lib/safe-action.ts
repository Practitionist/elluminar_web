import * as Sentry from "@sentry/nextjs";
import { headers } from "next/headers";
import { createMiddleware, createSafeActionClient } from "next-safe-action";

import type { OrgType } from "@/generated/prisma/enums";
import { CONTENT_TEAM_ROLES, isPlatformAdmin, type OrgRole } from "@/lib/auth/roles";
import { getSession, resolveTenantAccess, type TenantDenial } from "@/lib/auth/session";
import { ORG_TENANT_TYPES, STUDIO_TENANT_TYPES } from "@/lib/auth/tenant-access";
import { hasConfirmedAdulthood } from "@/lib/consent/gate";
import { checkRateLimit, type RateLimitPolicy } from "@/lib/rate-limit";
import { clientIp } from "@/lib/request-ip";

export class ActionError extends Error {}

/** Returns ActionError messages verbatim, masks everything else. */
const baseClient = createSafeActionClient({
  handleServerError(e) {
    if (e instanceof ActionError) return e.message;
    console.error("[action]", e);
    Sentry.captureException(e);
    return "Something went wrong. Please try again.";
  },
});

/**
 * Anyone at all, also someone signed in who has not confirmed being 18 or older. For complaints and
 * nothing else: `actionClient` would turn those people away.
 */
export const openActionClient = baseClient;

const UNCONFIRMED_MESSAGE =
  "Please confirm that you're 18 or older first: open your dashboard to do it.";

/**
 * Base client, open to visitors. A signed-in person who has not confirmed being 18 or older is
 * refused, so no action works for them except through `unconfirmedActionClient`.
 */
export const actionClient = baseClient.use(async ({ next }) => {
  const session = await getSession();
  if (session && !hasConfirmedAdulthood(session.user)) throw new ActionError(UNCONFIRMED_MESSAGE);
  return next();
});

/**
 * Rate-limits one action under a named policy (`src/lib/rate-limit.ts`):
 *
 *   export const createCheckout = authActionClient
 *     .use(rateLimit("checkout"))
 *     .inputSchema(...)
 *
 * Keyed by user id when the caller is signed in, otherwise by the client IP
 * the host vouches for (`src/lib/request-ip.ts`). Placed after the auth
 * middleware it reuses the session already in ctx; on `actionClient` it looks
 * the session up itself (deduped per request).
 *
 * `perOrganization` adds a second count shared by everyone in the organization, so
 * several members can't multiply the limit. It needs a tenant client before it.
 */
export function rateLimit(policy: RateLimitPolicy, opts: { perOrganization?: boolean } = {}) {
  return createMiddleware<{ serverError: string }>().define(async ({ next, ctx }) => {
    const inCtx = (ctx as { session?: { user: { id: string } } }).session;
    const userId = inCtx?.user.id ?? (await getSession())?.user.id;
    const ip = userId ? null : clientIp(await headers());
    const identity = userId ? `user:${userId}` : ip ? `ip:${ip}` : null;
    const identities = [identity];
    if (opts.perOrganization) {
      const tenant = (ctx as { tenant?: { id: string } }).tenant;
      if (!tenant) throw new Error(`rateLimit("${policy}"): perOrganization needs a tenant client`);
      identities.push(`org:${tenant.id}`);
    }
    for (const id of identities) {
      const verdict = await checkRateLimit(policy, id);
      if (!verdict.ok) {
        throw new ActionError(
          `Too many attempts. Please wait ${verdict.retryAfterSeconds} seconds and try again.`,
        );
      }
    }
    return next();
  });
}

/** Requires a signed-in user; exposes { session } in ctx. */
export const authActionClient = actionClient.use(async ({ next }) => {
  const session = await getSession();
  if (!session) throw new ActionError("You must be signed in.");
  Sentry.setUser({ id: session.user.id });
  return next({ ctx: { session } });
});

/** Changes to a person's own sign-in: nobody makes them for someone else, staff included. */
export const ownerActionClient = authActionClient.use(async ({ next, ctx }) => {
  if ((ctx.session.session as { impersonatedBy?: string | null }).impersonatedBy) {
    throw new ActionError("Only the account's owner can do this.");
  }
  return next({ ctx });
});

/** Signed in, confirmed or not. For the age gate's own action and nothing else. */
export const unconfirmedActionClient = baseClient.use(async ({ next }) => {
  const session = await getSession();
  if (!session) throw new ActionError("You must be signed in.");
  Sentry.setUser({ id: session.user.id });
  return next({ ctx: { session } });
});

/** Platform staff only, with two-factor passed in this session (`getSession`). */
export const adminActionClient = authActionClient.use(async ({ next, ctx }) => {
  const { staff } = ctx.session;
  if (staff?.missing && isPlatformAdmin(staff.role)) {
    throw new ActionError("Open the admin pages and finish two-factor first.");
  }
  if (!isPlatformAdmin(ctx.session.user.role)) throw new ActionError("Admin access required.");
  return next({ ctx });
});

/**
 * Actions answer a denial with an error, never a redirect: an action is called
 * by code, and a redirect would read as success to anything not following it.
 * A non-member gets the same words as a missing tenant.
 */
const TENANT_DENIAL_MESSAGE: Record<TenantDenial, string> = {
  "not-found": "Organisation not found.",
  "wrong-surface": "That isn't available for this kind of organisation.",
  inactive: "This organisation is suspended.",
  "not-approved": "This needs your organisation to be approved first.",
  role: "You don't have permission to do that.",
};

type TenantActionOptions = {
  /** Set for anything that sells, publishes or moves money (see `tenantStatusDenial`). */
  requireApproved?: boolean;
};

/**
 * Binds an action to a tenant the caller belongs to. The action's input must
 * include { tenantSlug }; ctx gains { tenant, membership }.
 *
 * `allowedTypes` gates the tenant's *surface* (see lib/auth/tenant-access).
 * Server actions are their own entry point, callable without rendering the page,
 * so the surface is checked here as well. Prefer `studioActionClient` / `orgActionClient`.
 */
export function tenantActionClient(
  allowedRoles: readonly OrgRole[] = CONTENT_TEAM_ROLES,
  allowedTypes?: readonly OrgType[],
  opts: TenantActionOptions = {},
) {
  return authActionClient.use(async ({ next, clientInput, ctx }) => {
    const tenantSlug = (clientInput as { tenantSlug?: string })?.tenantSlug;
    if (!tenantSlug) throw new ActionError("Missing organisation.");
    const access = await resolveTenantAccess(ctx.session, tenantSlug, {
      allowedRoles,
      allowedTypes,
      ...opts,
    });
    if (!access.ok) throw new ActionError(TENANT_DENIAL_MESSAGE[access.reason]);
    return next({
      ctx: { session: ctx.session, tenant: access.tenant, membership: access.membership },
    });
  });
}

/** Creator-studio actions — CREATOR tenants only. */
export function studioActionClient(
  allowedRoles: readonly OrgRole[] = CONTENT_TEAM_ROLES,
  opts: TenantActionOptions = {},
) {
  return tenantActionClient(allowedRoles, STUDIO_TENANT_TYPES, opts);
}

/**
 * Org-portal actions — ENTERPRISE/UNIVERSITY tenants only.
 *
 * `allowedRoles` is required rather than defaulted: org-portal work is licenses
 * and rosters, so the content-team default that suits the studio would quietly
 * hand INSTRUCTOR the keys. Every caller states its own roles.
 */
export function orgActionClient(allowedRoles: readonly OrgRole[], opts: TenantActionOptions = {}) {
  return tenantActionClient(allowedRoles, ORG_TENANT_TYPES, opts);
}
