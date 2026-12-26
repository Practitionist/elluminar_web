import { z } from "zod";

import { organizationNameSchema } from "@/lib/names";
import { slugSchema } from "@/lib/validation/tenant";

// ── Tenant creation ──────────────────────────────────────────────────

export const enterpriseTenantTypeSchema = z.enum(["ENTERPRISE", "UNIVERSITY"]);

export const adminCreateEnterpriseTenantSchema = z.object({
  name: organizationNameSchema,
  slug: slugSchema,
  type: enterpriseTenantTypeSchema,
  primaryAdminEmail: z.email(),
  about: z.string().max(2000).optional(),
});

export const applyAsOrganizationSchema = z.object({
  name: organizationNameSchema,
  slug: slugSchema,
  type: z.enum(["CREATOR", "ENTERPRISE", "UNIVERSITY"]),
  about: z.string().max(2000).optional(),
  supportEmail: z.email().optional().or(z.literal("")),
});

/** Most addresses one roster import takes; larger rosters go in several files. */
export const ROSTER_MAX_ROWS = 200;

/** Most seats an organization can put on one licence by itself. */
export const LICENSE_MAX_SEATS = 10_000;

// ── Licenses ─────────────────────────────────────────────────────────

const licenseBase = {
  tenantSlug: slugSchema,
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  contractRef: z.string().max(120).optional(),
  notes: z.string().max(2000).optional(),
};

export const createLicenseSchema = z
  .discriminatedUnion("kind", [
    z.object({
      ...licenseBase,
      kind: z.literal("CATALOG"),
      seats: z.number().int().min(1).max(LICENSE_MAX_SEATS),
      contractValueRupees: z.number().nonnegative().optional(),
      catalogCourseIds: z.array(z.uuid()).max(500).default([]),
    }),
    z.object({
      ...licenseBase,
      kind: z.literal("PROGRAM"),
      seats: z.number().int().min(1).max(LICENSE_MAX_SEATS),
      programId: z.uuid(),
      contractValueRupees: z.number().nonnegative().optional(),
    }),
    z.object({
      ...licenseBase,
      kind: z.literal("CREDIT_POOL"),
      contractValueRupees: z.number().min(0.01).max(100_000_000),
    }),
  ])
  .refine((v) => v.endsAt > v.startsAt, {
    message: "End date must be after the start date.",
  });

export const recordLicensePaymentSchema = z.object({
  licenseId: z.uuid(),
  amountRupees: z.number().min(0.01).max(100_000_000),
  // Required: it is the idempotency key for the payment (unique per provider).
  reference: z.string().trim().min(1).max(120),
});

export const confirmLicenseValueSchema = z.object({
  licenseId: z.uuid(),
  valueRupees: z.number().min(0.01).max(100_000_000),
});

const staffReason = z.string().trim().min(10, "Say why, in a sentence.").max(500);

export const setCreditAllowanceSchema = z.object({
  licenseId: z.uuid(),
  allowanceRupees: z.number().min(0).max(100_000_000),
  reason: staffReason,
});

export const activateLicenseSchema = z.object({ licenseId: z.uuid(), reason: staffReason });

export const licenseIdInput = z.object({
  tenantSlug: slugSchema,
  licenseId: z.uuid(),
});

// ── Roster ───────────────────────────────────────────────────────────

export const rosterRowSchema = z.object({
  email: z.email(),
  name: z.string().max(120).optional(),
});

export const importRosterSchema = z.object({
  tenantSlug: slugSchema,
  licenseId: z.uuid(),
  csv: z.string().min(3).max(60_000),
  allAdults: z.literal(true, { error: "Confirm that everyone listed is 18 or older." }),
});

export const seatActionSchema = z.object({
  tenantSlug: slugSchema,
  seatId: z.uuid(),
});

export const transferSeatSchema = seatActionSchema.extend({
  newEmail: z.email(),
  isAdult: z.literal(true, { error: "Confirm that this person is 18 or older." }),
});

// ── Programs ─────────────────────────────────────────────────────────

export const upsertProgramSchema = z.object({
  tenantSlug: slugSchema,
  programId: z.uuid().optional(),
  title: z.string().min(3).max(140),
  slug: slugSchema,
  description: z.string().max(5000).optional(),
  certificateTemplateId: z.uuid().optional().nullable(),
  coBrandPartnerName: organizationNameSchema.optional(),
});

export const programItemSchema = z.object({
  tenantSlug: slugSchema,
  programId: z.uuid(),
  itemType: z.enum(["COURSE", "PROJECT"]),
  courseId: z.uuid().optional(),
  projectId: z.uuid().optional(),
  required: z.boolean().default(true),
});

export const setUnlockRuleSchema = z.object({
  tenantSlug: slugSchema,
  programId: z.uuid(),
  itemId: z.uuid(),
  unlockAfterItemId: z.uuid().nullable(),
});

export const upsertProgramCohortSchema = z.object({
  tenantSlug: slugSchema,
  programId: z.uuid(),
  cohortId: z.uuid().optional(),
  name: z.string().min(2).max(120),
  startsAt: z.coerce.date().optional().nullable(),
  endsAt: z.coerce.date().optional().nullable(),
  capacity: z.number().int().positive().max(100000).optional().nullable(),
});

export const bulkEnrollSchema = z.object({
  tenantSlug: slugSchema,
  programCohortId: z.uuid(),
  seatIds: z.array(z.uuid()).min(1).max(1000),
});

export const moveSeatSchema = z.object({
  tenantSlug: slugSchema,
  programCohortId: z.uuid(),
  seatId: z.uuid(),
});

// ── Redemption / reports ───────────────────────────────────────

export const redeemSchema = z.object({
  licenseId: z.uuid(),
  itemType: z.enum(["COURSE", "PROJECT"]),
  courseId: z.uuid().optional(),
  projectId: z.uuid().optional(),
});

export const requestReportSchema = z.object({
  tenantSlug: slugSchema,
  kind: z.enum(["COMPLETION", "COMPLIANCE", "SKILL_GAP", "ENGAGEMENT"]),
  programCohortId: z.uuid().optional(),
});
