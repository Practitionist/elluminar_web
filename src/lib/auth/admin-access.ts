import { adminAc, userAc } from "better-auth/plugins/admin/access";

import type { PlatformRole } from "@/generated/prisma/enums";

/**
 * Permission table for Better Auth's admin plugin, keyed by `User.role`.
 *
 * The plugin looks roles up by exact key (`has-permission.mjs`), and its default
 * table is `{ admin, user }`: with the uppercase enum values stored on users,
 * every role misses and `/api/auth/admin/*` rejects everyone. Only ADMIN is a
 * platform admin (`isPlatformAdmin` in `roles.ts`); SUPPORT gets no admin-plugin
 * permission, the same as USER. Shared by the server and client plugins.
 * (No `ac` is passed: the plugin's default statements are the ones used here.)
 */
export const platformRoles = {
  ADMIN: adminAc,
  SUPPORT: userAc,
  USER: userAc,
} satisfies Record<PlatformRole, unknown>;

/** Everyone who works for the platform. These accounts need two-factor (`getSession`). */
export function isStaffRole(role: string | null | undefined): role is Exclude<PlatformRole, "USER"> {
  return role === "ADMIN" || role === "SUPPORT";
}
