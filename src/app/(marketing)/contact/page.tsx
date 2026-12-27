import Link from "next/link";

import { CompanyDetail } from "@/components/marketing/company-details";
import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { APPLY_AS_MENTOR_PATH, OPEN_STUDIO_PATH } from "@/components/marketing/teach-paths";
import { BRAND } from "@/lib/brand";
import { getCompanyDetails } from "@/lib/company";
import { darkPatternCheckIsCurrent } from "@/lib/company-fields";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/consent/notices";
import { formatIstDate } from "@/lib/ist";

export const metadata = {
  title: "Contact Us",
  description: `Support, grievance, and business contact details for ${BRAND.name}.`,
};

export default async function ContactPage() {
  const company = await getCompanyDetails();
  const checkedAt = company?.darkPatternCheckedAt ?? null;

  return (
    <LegalShell title="Contact Us" effectiveDate={LEGAL_EFFECTIVE_DATE}>
      <LegalSection heading="Support">
        <p>
          For help with your account, purchases, courses, or projects,
          write to us or call.
          <br />
          Email: <CompanyDetail details={company} field="sellerEmail" />
          <br />
          Phone: <CompanyDetail details={company} field="sellerPhone" />,{" "}
          <CompanyDetail details={company} field="supportLandline" />
        </p>
      </LegalSection>

      <LegalSection heading="Refunds and billing">
        <p>
          Refund requests are made from <strong>Orders → Request refund</strong>{" "}
          in your dashboard (see the refund policy for what qualifies). For billing
          questions or invoice corrections, write to support with your order ID.
        </p>
      </LegalSection>

      <LegalSection heading="Complaints and grievance officer">
        <p>
          Send a complaint, a request to take something down or a request about
          your personal data on the{" "}
          <Link href="/complaints" className="underline underline-offset-4">
            complaints page
          </Link>
          . You see its number and a copy at once. We confirm that we have
          read it within 48 hours and settle it within one month.
        </p>
        <p>
          Grievance officer: <CompanyDetail details={company} field="grievanceOfficerName" />,{" "}
          <CompanyDetail details={company} field="grievanceOfficerTitle" />
          <br />
          Email: <CompanyDetail details={company} field="grievanceEmail" />
          <br />
          Phone: <CompanyDetail details={company} field="grievancePhone" />,{" "}
          <CompanyDetail details={company} field="grievanceLandline" />
        </p>
      </LegalSection>

      <LegalSection heading="Company">
        <p>
          Legal name: <CompanyDetail details={company} field="sellerLegalName" />
          <br />
          CIN: <CompanyDetail details={company} field="sellerCin" />
          <br />
          Registered office: <CompanyDetail details={company} field="sellerAddress" />
          <br />
          Website: <CompanyDetail details={company} field="sellerWebsite" />
        </p>
        {/* Made again every few minutes with the details, so a check that is a year old drops out. */}
        {darkPatternCheckIsCurrent(checkedAt, new Date()) ? (
          <p>
            Self-audit certificate: on {formatIstDate(checkedAt, { dateStyle: "long" })} we checked
            this site against the Guidelines for Prevention and Regulation of Dark Patterns, 2023,
            and found it free of dark patterns.
          </p>
        ) : null}
      </LegalSection>

      <LegalSection heading="Instructors, authors, mentors and organisations">
        <p>
          To teach a course, write a project, or train a company team or a
          college class,{" "}
          <Link href={OPEN_STUDIO_PATH} className="underline underline-offset-4">
            open your studio or organisation
          </Link>
          . To review students&apos; projects,{" "}
          <Link href={APPLY_AS_MENTOR_PATH} className="underline underline-offset-4">
            apply as a mentor
          </Link>
          . You sign in first. Write to support if you have a question.
        </p>
      </LegalSection>
    </LegalShell>
  );
}
