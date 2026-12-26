import { z } from "zod";

import { organizationNameSchema } from "@/lib/names";

export const slugSchema = z
  .string()
  .min(3, "At least 3 characters")
  .max(48, "At most 48 characters")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Lowercase letters, numbers and hyphens only");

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
      website: z.url().optional().or(z.literal("")),
      youtube: z.url().optional().or(z.literal("")),
      x: z.url().optional().or(z.literal("")),
      linkedin: z.url().optional().or(z.literal("")),
    })
    .optional(),
});

export const inviteMemberSchema = z.object({
  tenantSlug: slugSchema,
  email: z.email(),
  role: z.enum(["ADMIN", "INSTRUCTOR", "MEMBER"]),
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(16).max(128),
});

export const reviewTenantSchema = z.object({
  tenantId: z.uuid(),
  decision: z.enum(["APPROVED", "SUSPENDED"]),
});
