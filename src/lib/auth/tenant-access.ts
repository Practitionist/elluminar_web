import type { OrgStatus, OrgType } from "@/generated/prisma/enums";

/**
 * Tenant-type authorization.
 *
 * `Organization.type` decides which *surface* a tenant belongs to, and the surfaces
 * are not interchangeable: the creator studio authors and prices catalog
 * courses, the org portal buys licenses and manages a roster. Membership and
 * org role say nothing about this — a university's OWNER is a legitimate
 * member of a legitimate tenant, and would sail through a membership+role gate
 * on `/studio/<their-slug>` and start authoring marketplace courses.
 *
 * Hiding the surface in the sidebar (`lib/nav/surfaces.ts`) is UX, not
 * authorization — the URL is still typeable. This is the same class of hole as
 * a grading check that only the UI enforces. Keep the predicate pure and in one
 * place so the route guard, the server-action guard and the tests can't drift.
 */

/** Tenant types that may open the creator studio (`/studio/**`). */
export const STUDIO_TENANT_TYPES = ["CREATOR"] as const satisfies readonly OrgType[];

/** Tenant types that may open the org portal (`/org/**`). */
export const ORG_TENANT_TYPES = [
  "ENTERPRISE",
  "UNIVERSITY",
] as const satisfies readonly OrgType[];

export function canAccessTenantType(input: {
  tenantType: OrgType;
  /** Omitted (or empty) means the caller imposes no type constraint. */
  allowedTypes?: readonly OrgType[];
  isPlatformAdmin: boolean;
}): boolean {
  const { tenantType, allowedTypes, isPlatformAdmin } = input;
  if (!allowedTypes || allowedTypes.length === 0) return true;
  // Platform staff keep their global override. There is no preview-deploy
  // override: dashboards are reviewed with seeded per-role accounts, never by
  // switching authorization off for a hostname.
  if (isPlatformAdmin) return true;
  return allowedTypes.includes(tenantType);
}

/**
 * Tenant status as a capability requirement, not a blanket gate.
 *
 *  - SUSPENDED / CLOSED: nothing. The tenant was switched off.
 *  - APPLIED / IN_REVIEW: may use its surface — an applicant is meant to draft
 *    while waiting (the layouts show them a banner) — but may not do anything
 *    that needs the platform's approval. Callers that sell, publish or move
 *    money pass `requireApproved`.
 *  - Platform admins are never blocked: they have to be able to open a
 *    suspended tenant to deal with it.
 */
export function tenantStatusDenial(input: {
  status: OrgStatus;
  requireApproved?: boolean;
  isPlatformAdmin: boolean;
}): "inactive" | "not-approved" | null {
  if (input.isPlatformAdmin) return null;
  if (input.status === "SUSPENDED" || input.status === "CLOSED") return "inactive";
  if (input.requireApproved && input.status !== "APPROVED") return "not-approved";
  return null;
}

/**
 * The surface a tenant of this type actually belongs to — where a denied user
 * is sent, so a wrong-surface URL lands on the right dashboard instead of a
 * dead end.
 */
export function tenantHomePath(tenantSlug: string, tenantType: OrgType): string {
  switch (tenantType) {
    case "CREATOR":
      return `/studio/${tenantSlug}`;
    case "ENTERPRISE":
    case "UNIVERSITY":
      return `/org/${tenantSlug}`;
  }
}
