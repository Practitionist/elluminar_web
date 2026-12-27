import type { OrganizationRole, PlatformRole } from "@/generated/prisma/enums";

export type { OrganizationRole, PlatformRole };

/** The words for a role on every screen. The database value is never shown. */
export const ORGANIZATION_ROLE_LABEL: Readonly<Record<OrganizationRole, string>> = {
  ORG_OWNER: "owner",
  ORG_ADMIN: "admin",
  ORG_INSTRUCTOR: "instructor",
  ORG_STUDENT: "member",
};

/** Roles that may author course content and grade learner work. */
export const CONTENT_TEAM_ROLES = [
  "ORG_OWNER",
  "ORG_ADMIN",
  "ORG_INSTRUCTOR",
] as const satisfies readonly OrganizationRole[];

/**
 * Permission matrix: the roles each membership role may act as. Owner and admin
 * may do instructor work; a student acts only as a student.
 */
export const ORG_ROLE_GRANTS: Readonly<Record<OrganizationRole, readonly OrganizationRole[]>> = {
  ORG_OWNER: ["ORG_OWNER", "ORG_ADMIN", "ORG_INSTRUCTOR", "ORG_STUDENT"],
  ORG_ADMIN: ["ORG_ADMIN", "ORG_INSTRUCTOR", "ORG_STUDENT"],
  ORG_INSTRUCTOR: ["ORG_INSTRUCTOR", "ORG_STUDENT"],
  ORG_STUDENT: ["ORG_STUDENT"],
};

export function hasOrgRole(
  role: OrganizationRole | null | undefined,
  allowed: readonly OrganizationRole[],
): boolean {
  if (!role) return false;
  const grants = ORG_ROLE_GRANTS[role];
  return allowed.some((a) => grants.includes(a));
}

/** Platform-staff check on `User.role`; only `ADMIN` passes. */
export function isPlatformAdmin(role: PlatformRole | string | null | undefined): boolean {
  return role === "ADMIN";
}

/**
 * Grading authority: platform staff, or a content-team role. An ORG_STUDENT never
 * grades, because enterprise and university learners are provisioned as students.
 */
export function canGrade(input: {
  membershipRole: OrganizationRole | null | undefined;
  isPlatformAdmin: boolean;
}): boolean {
  if (input.isPlatformAdmin) return true;
  return hasOrgRole(input.membershipRole, CONTENT_TEAM_ROLES);
}
