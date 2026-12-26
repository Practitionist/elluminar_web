import type { MemberRole, PlatformRole } from "@/generated/prisma/enums";

export type { MemberRole, PlatformRole };

/** One role per `Membership` row. */
export type OrgRole = MemberRole;

/** Roles that may author course content and grade learner work. */
export const CONTENT_TEAM_ROLES = ["OWNER", "ADMIN", "INSTRUCTOR"] as const satisfies readonly OrgRole[];

/**
 * Permission matrix: the roles each membership role may act as. Owner and admin
 * may do instructor work; a plain member acts only as a member.
 */
export const ORG_ROLE_GRANTS: Readonly<Record<OrgRole, readonly OrgRole[]>> = {
  OWNER: ["OWNER", "ADMIN", "INSTRUCTOR", "MEMBER"],
  ADMIN: ["ADMIN", "INSTRUCTOR", "MEMBER"],
  INSTRUCTOR: ["INSTRUCTOR", "MEMBER"],
  MEMBER: ["MEMBER"],
};

export function hasOrgRole(role: MemberRole | null | undefined, allowed: readonly OrgRole[]): boolean {
  if (!role) return false;
  const grants = ORG_ROLE_GRANTS[role];
  return allowed.some((a) => grants.includes(a));
}

/** Platform-staff check on `User.role`; only `ADMIN` passes. */
export function isPlatformAdmin(role: PlatformRole | string | null | undefined): boolean {
  return role === "ADMIN";
}

/**
 * Grading authority: platform staff, or a content-team role. A plain MEMBER never
 * grades, because enterprise and university learners are provisioned as members.
 */
export function canGrade(input: {
  membershipRole: MemberRole | null | undefined;
  isPlatformAdmin: boolean;
}): boolean {
  if (input.isPlatformAdmin) return true;
  return hasOrgRole(input.membershipRole, CONTENT_TEAM_ROLES);
}
