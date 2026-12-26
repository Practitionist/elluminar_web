import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { BRAND } from "@/lib/brand";

export const metadata = {
  title: "Contact Us",
  description: `Support, grievance, and business contact details for ${BRAND.name}.`,
};

export default function ContactPage() {
  return (
    <LegalShell title="Contact Us" effectiveDate="26 December 2026">
      <LegalSection heading="Support">
        <p>
          For help with your account, purchases, courses, or projects, email{" "}
          <a
            href={`mailto:${BRAND.supportEmail}`}
            className="underline underline-offset-4"
          >
            {BRAND.supportEmail}
          </a>
          .
        </p>
      </LegalSection>

      <LegalSection heading="Refunds and billing">
        <p>
          Refund requests are made from <strong>Orders → Request refund</strong>{" "}
          in your dashboard (see the refund policy for what qualifies). For billing
          questions or invoice corrections, email{" "}
          <a
            href={`mailto:${BRAND.supportEmail}`}
            className="underline underline-offset-4"
          >
            {BRAND.supportEmail}
          </a>{" "}
          with your order ID.
        </p>
      </LegalSection>

      <LegalSection heading="Grievance officer">
        <p>
          Complaints under the Information Technology Act, the Consumer
          Protection (E-Commerce) Rules, or the DPDP Act, 2023 — including
          content takedown and data-rights requests — may be addressed to the
          Grievance Officer at{" "}
          <a
            href={`mailto:${BRAND.grievanceEmail}`}
            className="underline underline-offset-4"
          >
            {BRAND.grievanceEmail}
          </a>
          . We acknowledge within 48 hours.
        </p>
      </LegalSection>

      <LegalSection heading="Registered office">
        <p>
          {BRAND.legalEntity}
          <br />
          {BRAND.registeredAddress}
        </p>
      </LegalSection>

      <LegalSection heading="Instructors, authors, mentors and organisations">
        <p>
          Want to teach a course, write or review a project, or train a company
          team or a college class? Email{" "}
          <a
            href={`mailto:${BRAND.supportEmail}`}
            className="underline underline-offset-4"
          >
            {BRAND.supportEmail}
          </a>{" "}
          with the subject &ldquo;Instructor&rdquo;, &ldquo;Author&rdquo;,
          &ldquo;Mentor&rdquo; or &ldquo;Organisation&rdquo;.
        </p>
      </LegalSection>
    </LegalShell>
  );
}
