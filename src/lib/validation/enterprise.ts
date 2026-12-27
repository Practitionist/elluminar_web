import { z } from "zod";

import { organizationNameSchema } from "@/lib/names";
import { gstinSchema, gstStateCodeSchema } from "@/lib/validation/gst";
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

const staffReason = z.string().trim().min(10, "Say why, in a sentence.").max(500);

export const recordLicensePaymentSchema = z
  .object({
    licenseId: z.uuid(),
    /** What reached our account. Zero only for tax deducted from an earlier transfer. */
    amountRupees: z.number().min(0).max(100_000_000),
    /** Income tax the buyer kept back (TDS). */
    taxDeductedRupees: z.number().min(0).max(100_000_000).default(0),
    // Required: it is the idempotency key for the payment (unique per provider).
    // One spelling, so that the same transfer typed in another way is still recognised.
    reference: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .toUpperCase()
      .transform((v) => v.replace(/\s+/g, "")),
    /** Staff checked that more than the contract's value really arrived. */
    acceptExcess: z.boolean().default(false),
  })
  .refine((v) => v.amountRupees + v.taxDeductedRupees >= 0.01, {
    message: "Enter the amount received.",
    path: ["amountRupees"],
  });

export const reversePaymentSchema = z.object({ paymentId: z.uuid(), reason: staffReason });

export const createTrialSchema = z
  .object({
    organizationId: z.uuid(),
    kind: z.enum(["CATALOG", "PROGRAM"]),
    programId: z.uuid().optional(),
    courseIds: z.array(z.uuid()).max(100).default([]),
    seats: z.number().int().min(1).max(500),
    endsAt: z.coerce.date(),
  })
  .refine((v) => v.kind !== "PROGRAM" || v.programId, {
    message: "Pick a program.",
    path: ["programId"],
  })
  .refine((v) => v.kind !== "CATALOG" || v.courseIds.length > 0, {
    message: "Pick at least one course.",
    path: ["courseIds"],
  });

export const moveTrialStudentsSchema = z.object({ trialId: z.uuid(), licenseId: z.uuid() });

/** The outer limits are also in the database (`platform_settings_trial_limits`). */
export const trialLimitsSchema = z.object({
  trialMaxStudents: z.number().int().min(1).max(500),
  trialMaxDays: z.number().int().min(1).max(366),
});

export const issueProformaSchema = z.object({
  licenseId: z.uuid(),
  dueAt: z.coerce.date(),
  /** The open proforma the page showed, which the new one replaces. */
  replacesId: z.uuid().nullable(),
});

export const proformaIdSchema = z.object({ proformaId: z.uuid() });

// ── Billing ──────────────────────────────────────────────────────────

/** Trimmed, and an empty field means none. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null);

export const billingDetailsSchema = z
  .object({
    tenantSlug: slugSchema,
    legalName: z.string().trim().min(2, "Enter the legal name.").max(200),
    billingAddress: z.string().trim().min(10, "Enter the full address.").max(500),
    stateCode: gstStateCodeSchema,
    gstin: z
      .literal("")
      .transform(() => null)
      .or(gstinSchema),
    billingEmail: z.email("Enter the billing contact's email."),
  })
  .refine((v) => !v.gstin || v.gstin.startsWith(v.stateCode), {
    message: "This GSTIN belongs to another state.",
    path: ["gstin"],
  });

export const purchaseOrderSchema = z.object({
  tenantSlug: slugSchema,
  licenseId: z.uuid(),
  purchaseOrderRef: optionalText(60),
});

export const bankDetailsSchema = z.object({
  bankAccountName: z.string().trim().min(2).max(200),
  bankName: z.string().trim().min(2).max(200),
  bankAccountNumber: z
    .string()
    .trim()
    .regex(/^\d{6,18}$/, "Enter the account number, digits only."),
  bankIfsc: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "Enter a valid 11-character IFSC."),
});

export const confirmLicenseValueSchema = z.object({
  licenseId: z.uuid(),
  valueRupees: z.number().min(0.01).max(100_000_000),
});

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
