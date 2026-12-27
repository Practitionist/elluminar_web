import Link from "next/link";

import { CompanyDetail } from "@/components/marketing/company-details";
import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { getSession } from "@/lib/auth/session";
import { BRAND } from "@/lib/brand";
import { getCompanyDetails } from "@/lib/company";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/consent/notices";
import { dataRequestsOn } from "@/lib/privacy/requests";

import { ComplaintForm } from "./complaint-form";
import { ComplaintLookup } from "./complaint-lookup";

export const metadata = {
  title: "Complaints",
  description: `Send ${BRAND.name} a complaint, get a number for it at once, and see where it stands.`,
};

export default async function ComplaintsPage() {
  const [session, company, dataPage] = await Promise.all([getSession(), getCompanyDetails(), dataRequestsOn()]);

  return (
    <LegalShell title="Complaints" effectiveDate={LEGAL_EFFECTIVE_DATE}>
      <LegalSection heading="Send a complaint">
        <p>
          You don&rsquo;t need an account. As soon as you send it, you see its number and a copy of
          what we recorded, which you can print or save. If you are signed in, we also email you the
          copy; otherwise we email only the number, because we can&rsquo;t know that the address is
          yours. To ask for a refund, use <strong>Orders → Request refund</strong> instead: it
          is faster.
        </p>
        <ComplaintForm
          account={session ? { name: session.user.name, email: session.user.email } : null}
          dataPage={dataPage}
        />
      </LegalSection>

      <LegalSection heading="How long it takes">
        <ul>
          <li>We confirm that we have read your complaint within 48 hours.</li>
          <li>We settle it within one month of the day we received it.</li>
          <li>
            A request to take something down is faster. The times are in our{" "}
            <Link href="/content-removal" className="underline underline-offset-4">
              content removal rule
            </Link>
            .
          </li>
        </ul>
        <p>
          We keep a complaint, with your name and email address, for 2 years after we have answered
          it, and then delete it.
        </p>
      </LegalSection>

      <LegalSection heading="See where yours stands">
        <ComplaintLookup />
      </LegalSection>

      <LegalSection heading="Who answers">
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

      <LegalSection heading="If we don’t settle it">
        <p>
          You can call the National Consumer Helpline of the Government of India on{" "}
          <a href="tel:1915" className="underline underline-offset-4">
            1915
          </a>{" "}
          or use{" "}
          <a href="https://consumerhelpline.gov.in" className="underline underline-offset-4">
            consumerhelpline.gov.in
          </a>
          . You can also go to a consumer commission. You can do either at any time, whatever we
          answer.
        </p>
      </LegalSection>
    </LegalShell>
  );
}
