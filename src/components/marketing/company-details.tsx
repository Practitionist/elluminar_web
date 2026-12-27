import { getCompanyDetails, type PublicCompanyDetails } from "@/lib/company";
import type { CompanyField } from "@/lib/company-fields";

/** What stands in for a detail that staff have not filled in. */
export const NOT_PUBLISHED = "not published yet";

const LINK = "underline underline-offset-4";

/** One detail as text or as a link to use it, or the honest gap. */
export function CompanyDetail({
  details,
  field,
}: {
  details: PublicCompanyDetails | null;
  field: CompanyField;
}) {
  const value = details?.[field];
  if (!value) return <>{NOT_PUBLISHED}</>;
  if (field === "sellerEmail" || field === "grievanceEmail") {
    return (
      <a href={`mailto:${value}`} className={LINK}>
        {value}
      </a>
    );
  }
  if (
    field === "sellerPhone" ||
    field === "supportLandline" ||
    field === "grievancePhone" ||
    field === "grievanceLandline"
  ) {
    return (
      <a href={`tel:${value.replace(/[^\d+]/g, "")}`} className={LINK}>
        {value}
      </a>
    );
  }
  return <span className="whitespace-pre-line">{value}</span>;
}

/** The company's legal name inside a sentence. */
export async function CompanyName() {
  const details = await getCompanyDetails();
  return <>{details?.sellerLegalName ?? `the company behind this site (legal name ${NOT_PUBLISHED})`}</>;
}
