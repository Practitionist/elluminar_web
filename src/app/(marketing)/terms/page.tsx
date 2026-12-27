import Link from "next/link";

import { CompanyDetail, CompanyName } from "@/components/marketing/company-details";
import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { BRAND } from "@/lib/brand";
import { getCompanyDetails } from "@/lib/company";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/consent/notices";

export const metadata = {
  title: "Terms of Service",
  description: `Terms of Service for ${BRAND.name}.`,
};

export default async function TermsPage() {
  const company = await getCompanyDetails();
  return (
    <LegalShell title="Terms of Service" effectiveDate={LEGAL_EFFECTIVE_DATE}>
      <LegalSection heading="1. Who we are">
        <p>
          <CompanyName /> (&ldquo;{BRAND.name}&rdquo;, &ldquo;we&rdquo;,
          &ldquo;us&rdquo;) runs an online learning platform. We sell courses,
          live cohorts and projects that a mentor reviews, to students and to
          colleges and companies that pay for their people. What you buy here,
          you buy from us. These Terms govern your use of the platform. By
          creating an account or making a purchase, you agree to them.
        </p>
      </LegalSection>

      <LegalSection heading="2. Accounts">
        <p>
          You must provide accurate information when registering and keep your
          credentials secure. You are responsible for activity under your
          account. We may suspend accounts that violate these Terms, our
          policies, or applicable law.
        </p>
        <p>
          <strong>You must be 18 or older.</strong> We have no way to record a
          parent&rsquo;s consent yet, so please don&rsquo;t open an account if you are
          younger. We ask you to confirm your age before you use an account, and
          we keep a record of your answer and of your acceptance of these Terms.
          A college or company that adds people to the platform must confirm
          that everyone it lists is 18 or older.
        </p>
      </LegalSection>

      <LegalSection heading="3. Purchases, pricing, and taxes">
        <p>
          Prices are displayed in Indian Rupees (INR). The price shown is
          the price you pay: if tax applies, it is already included. When we show
          a discount, we also show the lowest price of the 30 days before it.
          Payments
          are processed by our payment partners (currently Razorpay). Subscriptions renew
          automatically at the stated interval until cancelled; you can cancel
          anytime from your billing settings, effective at the end of the
          current billing period. An invoice is issued for each order,
          subscription charge and organisation contract payment, and you can
          download it from your account.
        </p>
      </LegalSection>

      <LegalSection heading="4. Refunds">
        <p>
          Refunds are governed by our{" "}
          <Link href="/refund-policy" className="underline underline-offset-4">
            Refund Policy
          </Link>
          . It is part of these Terms.
        </p>
        <p>
          If a college or company gave you a course or a project, you paid
          nothing for it yourself, so there is nothing to refund to you. Your
          access ends when your place or its contract ends, and unfinished
          projects stop. What you chose with its credit stays open until that
          credit ends. Finished projects and credentials stay yours.
        </p>
      </LegalSection>

      <LegalSection heading="5. Content and licenses">
        <p>
          Course and project content belongs to us, or to the instructors and
          authors who made it (or their licensors). Your purchase grants you a personal,
          non-transferable, non-exclusive license to access the content for
          your own learning. You may not record, re-distribute, resell, or
          publicly share paid content. Work you produce in projects
          (repositories, submissions, files) remains yours; you grant us a
          license to host it and to show it to the instructor or author, the
          mentor and the staff who review it. We don&rsquo;t publish it or share it with employers.
        </p>
      </LegalSection>

      <LegalSection heading="6. Credentials and integrity">
        <p>
          A course certificate means every lesson was completed. A project
          credential means a mentor reviewed the work and passed it. We
          don&rsquo;t run automatic plagiarism or AI detection: a person decides. We
          may withhold or revoke a credential for plagiarism, impersonation,
          AI-generated work presented as your own without saying so, or
          another integrity violation. The public verification page then shows
          the credential as revoked.
        </p>
        <p>
          If your mentor fails you at the final marking, you can appeal once,
          within 14 days, and say why. Our staff decide. If they accept, a
          different mentor marks the same work, and that marking is final. You
          cannot appeal if a step your mentor has to review was never handed in,
          or once the project was refunded or its college or company stopped
          paying for it.
        </p>
        <p>
          Anyone who has the code or link of your credential can see its public
          page. You decide whether it shows your scores. The{" "}
          <Link href="/privacy" className="underline underline-offset-4">
            Privacy Policy
          </Link>{" "}
          lists what is on it.
        </p>
      </LegalSection>

      <LegalSection heading="7. Acceptable use">
        <ul>
          <li>No unlawful, infringing, or fraudulent activity.</li>
          <li>No harassment or abuse of students, instructors, authors or mentors.</li>
          <li>
            No scraping, reverse engineering, or circumventing access controls,
            drip schedules, or paywalls.
          </li>
          <li>No sharing of accounts or purchased content.</li>
        </ul>
      </LegalSection>

      <LegalSection heading="8. Instructors, authors and mentors">
        <p>
          Instructors, authors and mentors work with us under separate
          agreements. We check every course and project before it is published,
          and may take down content that breaks the law or these Terms. How to
          ask for that, and how fast we act, is in our{" "}
          <Link href="/content-removal" className="underline underline-offset-4">
            content removal rule
          </Link>
          .
        </p>
      </LegalSection>

      <LegalSection heading="9. Disclaimers and liability">
        <p>
          The platform is provided &ldquo;as is&rdquo;. We do not guarantee
          employment outcomes, salary changes, or placement. To the maximum
          extent permitted by law, our aggregate liability for any claim is
          limited to the amount you paid us in the 12 months preceding the
          claim. Nothing in these Terms limits liability that cannot be limited
          under Indian law.
        </p>
      </LegalSection>

      <LegalSection heading="10. Governing law and disputes">
        <p>
          These Terms are governed by the laws of India. Courts at our
          registered place of business have exclusive jurisdiction, subject to
          any mandatory consumer-protection rights you hold.
        </p>
      </LegalSection>

      <LegalSection heading="11. Grievance officer">
        <p>
          Send a complaint on our{" "}
          <Link href="/complaints" className="underline underline-offset-4">
            complaints page
          </Link>
          , with or without an account. You get a number and a copy of what we
          recorded. We confirm that we have read it within 48 hours and settle it
          within one month. Our Grievance Officer is{" "}
          <CompanyDetail details={company} field="grievanceOfficerName" />,{" "}
          <CompanyDetail details={company} field="grievanceOfficerTitle" /> (email:{" "}
          <CompanyDetail details={company} field="grievanceEmail" />, phone:{" "}
          <CompanyDetail details={company} field="grievancePhone" />,{" "}
          <CompanyDetail details={company} field="grievanceLandline" />).
        </p>
      </LegalSection>

      <LegalSection heading="12. Changes">
        <p>
          We may update these Terms. Material changes will be notified by email
          or in-app notice at least 7 days before they take effect. Continued
          use after the effective date constitutes acceptance.
        </p>
      </LegalSection>
    </LegalShell>
  );
}
