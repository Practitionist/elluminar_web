import { z } from "zod";

import { organizationNameSchema } from "@/lib/names";
import { optionalHttpUrlSchema } from "@/lib/validation/url";

export const slugSchema = z
  .string()
  .min(3, "At least 3 characters")
  .max(48, "At most 48 characters")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Lowercase letters, numbers and hyphens only");

/**
 * A person's id in the lower case the database returns, so it can be compared with a stored one: `z.uuid()`
 * also accepts capitals.
 */
export const personIdSchema = z.uuid().toLowerCase();

export const createCreatorApplicationSchema = z.object({
  name: organizationNameSchema,
  slug: slugSchema,
  about: z.string().max(2000).optional(),
  supportEmail: z.email().optional().or(z.literal("")),
});

export const updateTenantSettingsSchema = z.object({
  tenantSlug: slugSchema,
  displayName: organizationNameSchema,
  about: z.string().max(5000).optional(),
  supportEmail: z.email().optional().or(z.literal("")),
  socials: z
    .object({
      website: optionalHttpUrlSchema,
      youtube: optionalHttpUrlSchema,
      x: optionalHttpUrlSchema,
      linkedin: optionalHttpUrlSchema,
    })
    .optional(),
});

/**
 * Who a studio may invite. ORG_STUDENT is someone an organization brings in to learn, which the roster of
 * a buying organization does (`src/actions/roster.ts`).
 */
export const INVITABLE_ROLES = ["ORG_ADMIN", "ORG_INSTRUCTOR"] as const;

export const inviteMemberSchema = z.object({
  tenantSlug: slugSchema,
  email: z.email(),
  role: z.enum(INVITABLE_ROLES),
});

/** Owner-only team management (`src/actions/members.ts`). */
export const memberActionSchema = z.object({
  tenantSlug: slugSchema,
  membershipId: z.uuid(),
});

export const changeMemberRoleSchema = memberActionSchema.extend({
  role: z.enum(["ORG_OWNER", "ORG_ADMIN", "ORG_INSTRUCTOR", "ORG_STUDENT"]),
});

export const invitationActionSchema = z.object({
  tenantSlug: slugSchema,
  invitationId: z.uuid(),
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(16).max(128),
  /** Which text about what the organisation can see was on the page. */
  notice: z.string().max(64).optional(),
});

export const reviewTenantSchema = z.object({
  tenantId: z.uuid(),
  side: z.enum(["sell", "buy"]),
  decision: z.enum(["APPROVED", "SUSPENDED"]),
});
