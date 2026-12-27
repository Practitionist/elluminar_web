import type { OrganizationRole, PlatformRole } from "@/generated/prisma/enums";

export type { OrganizationRole, PlatformRole };

/**
 * The words for a role on every screen; the database value is never shown. What each role may do is in
 * `permissions.ts`.
 */
export const ORGANIZATION_ROLE_LABEL: Readonly<Record<OrganizationRole, string>> = {
  ORG_OWNER: "owner",
  ORG_ADMIN: "admin",
  ORG_INSTRUCTOR: "instructor",
  ORG_STUDENT: "member",
};

/** Platform-staff check on `User.role`; only `ADMIN` passes. */
export function isPlatformAdmin(role: PlatformRole | string | null | undefined): boolean {
  return role === "ADMIN";
}
