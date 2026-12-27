import { z } from "zod";

/**
 * What the law and Razorpay want to see about the company on the site, as columns of
 * `PlatformSettings` (docs/decisions/0026-consumer-rules-2027.md). Staff fill them in on
 * `/admin/company`; the values are never in git. Those starting with `seller` are printed on invoices too.
 */
export const COMPANY_FIELDS = {
  sellerLegalName: "Legal name",
  sellerAddress: "Address of the registered office",
  sellerCin: "Company number (CIN)",
  sellerWebsite: "Website",
  sellerEmail: "Support email",
  sellerPhone: "Support phone (mobile)",
  supportLandline: "Support phone (landline)",
  grievanceOfficerName: "Name of the grievance officer",
  grievanceOfficerTitle: "Position of the grievance officer",
  grievanceEmail: "Email of the grievance officer",
  grievancePhone: "Phone of the grievance officer (mobile)",
  grievanceLandline: "Phone of the grievance officer (landline)",
} as const;

export type CompanyField = keyof typeof COMPANY_FIELDS;
export type CompanyDetails = Record<CompanyField, string | null>;

export const COMPANY_FIELD_NAMES = Object.keys(COMPANY_FIELDS) as CompanyField[];

/** The labels of what is still missing, in the order of the form. */
export function missingCompanyDetails(details: CompanyDetails | null): string[] {
  return COMPANY_FIELD_NAMES.filter((field) => !details?.[field]?.trim()).map(
    (field) => COMPANY_FIELDS[field],
  );
}

const optional = (value: z.ZodString) => z.union([z.literal(""), value]);
const line = (max: number) => optional(z.string().trim().max(max).regex(/^[^\r\n]*$/, "One line only"));
const phone = optional(z.string().trim().regex(/^\+?[\d ()-]{8,20}$/, "Enter a phone number"));
const email = z.union([z.literal(""), z.email("Enter an email address").max(200)]);

/** An empty field takes the value away, and live payments stop until it is back. */
export const companyDetailsSchema = z.object({
  sellerLegalName: line(200),
  sellerAddress: optional(z.string().trim().max(500)),
  sellerCin: optional(
    z.string().trim().toUpperCase().regex(/^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/, "A CIN has 21 characters"),
  ),
  sellerWebsite: line(200),
  sellerEmail: email,
  sellerPhone: phone,
  supportLandline: phone,
  grievanceOfficerName: line(120),
  grievanceOfficerTitle: line(120),
  grievanceEmail: email,
  grievancePhone: phone,
  grievanceLandline: phone,
} satisfies Record<CompanyField, z.ZodType>);

/** How long a self-check for dark patterns is shown: the rule asks for one a year. */
const CHECK_VALID_MS = 365 * 86_400_000;

export const darkPatternCheckIsCurrent = (checkedAt: Date | null, now: Date): checkedAt is Date =>
  checkedAt !== null && checkedAt <= now && now.getTime() - checkedAt.getTime() < CHECK_VALID_MS;
