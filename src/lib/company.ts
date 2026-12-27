import "server-only";

import { unstable_cache } from "next/cache";

import type { ProviderMode } from "@/generated/prisma/enums";
import {
  COMPANY_FIELDS,
  type CompanyDetails,
  type CompanyField,
  missingCompanyDetails,
} from "@/lib/company-fields";
import { db } from "@/lib/db";

/** Invalidated when staff save `/admin/company`. */
export const COMPANY_DETAILS_TAG = "company-details";

const SELECT = Object.fromEntries(
  Object.keys(COMPANY_FIELDS).map((field) => [field, true]),
) as Record<CompanyField, true>;

const readDetails = async () => {
  const row = await db.platformSettings.findUnique({
    where: { id: 1 },
    select: { ...SELECT, darkPatternCheckedAt: true },
  });
  // The cache stores JSON, so a date would come back as a string anyway.
  return row && { ...row, darkPatternCheckedAt: row.darkPatternCheckedAt?.toISOString() ?? null };
};

const cachedDetails = unstable_cache(readDetails, ["company-details"], {
  revalidate: 300,
  tags: [COMPANY_DETAILS_TAG],
});

export type PublicCompanyDetails = CompanyDetails & { darkPatternCheckedAt: Date | null };

/**
 * The details for a public page, or null while none can be read: the build has no database, and a
 * footer must not take the site down. A failure is not cached, and a page made without them is made
 * again after 5 minutes.
 */
export async function getCompanyDetails(): Promise<PublicCompanyDetails | null> {
  try {
    const details = await cachedDetails();
    return (
      details && {
        ...details,
        darkPatternCheckedAt: details.darkPatternCheckedAt
          ? new Date(details.darkPatternCheckedAt)
          : null,
      }
    );
  } catch (err) {
    console.error("[company details]", err);
    return null;
  }
}

export const LIVE_PAYMENTS_REFUSED =
  "We can't take payments yet, because our company details are not complete. Nothing was charged.";

/**
 * Why no new live payment may start, in words for the buyer, or null. Real money is taken only when
 * the site says who takes it and who answers complaints. Test payments are not held up. Read from the
 * table, not from the cache.
 */
export async function livePaymentProblem(mode: ProviderMode | null): Promise<string | null> {
  if (mode !== "LIVE") return null;
  const details = await db.platformSettings.findUnique({ where: { id: 1 }, select: SELECT });
  return missingCompanyDetails(details).length > 0 ? LIVE_PAYMENTS_REFUSED : null;
}
