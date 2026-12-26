import Link from "next/link";

import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { BRAND } from "@/lib/brand";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/consent/notices";

export const metadata = {
  title: "Terms of Service",
  description: `Terms of Service for ${BRAND.name}.`,
};

export default function TermsPage() {
  return (
    <LegalShell title="Terms of Service" effectiveDate={LEGAL_EFFECTIVE_DATE}>
      <LegalSection heading="1. Who we are">
        <p>
          {BRAND.legalEntity} (&ldquo;{BRAND.name}&rdquo;, &ldquo;we&rdquo;,
          &ldquo;us&rdquo;) operates an online learning and project-completion
          platform where independent creators and mentors publish courses,
          cohorts, and mentor-guided projects, and learners purchase and
          complete them. These Terms govern your use of the platform. By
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
          A company or university that adds people to the platform must confirm
          that everyone it lists is 18 or older.
        </p>
      </LegalSection>

      <LegalSection heading="3. Purchases, pricing, and taxes">
        <p>
          Prices are displayed in Indian Rupees (INR) and are inclusive of
          applicable GST unless stated otherwise. Payments are processed by our
          payment partners (currently Razorpay). Subscriptions renew
          automatically at the stated interval until cancelled; you can cancel
          anytime from your billing settings, effective at the end of the
          current billing period. A tax invoice is issued automatically for each
          course, cohort and project order. Subscription charges and
          organisation contracts don&rsquo;t get an automatic invoice yet; write to us
          for one.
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
      </LegalSection>

      <LegalSection heading="5. Content and licenses">
        <p>
          Course and project content belongs to the creators who publish it (or
          their licensors). Your purchase grants you a personal,
          non-transferable, non-exclusive license to access the content for
          your own learning. You may not record, re-distribute, resell, or
          publicly share paid content. Work you produce in projects
          (repositories, submissions, files) remains yours; you grant us a
          license to host it and to show it to the creator, the mentor and the
          staff who review it. We don&rsquo;t publish it or share it with employers.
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
      </LegalSection>

      <LegalSection heading="7. Acceptable use">
        <ul>
          <li>No unlawful, infringing, or fraudulent activity.</li>
          <li>No harassment or abuse of learners, creators, or mentors.</li>
          <li>
            No scraping, reverse engineering, or circumventing access controls,
            drip schedules, or paywalls.
          </li>
          <li>No sharing of accounts or purchased content.</li>
        </ul>
      </LegalSection>

      <LegalSection heading="8. Creators and mentors">
        <p>
          Creators and mentors are independent parties, not our employees.
          Separate marketplace agreements govern revenue share, payouts, and
          conduct. We moderate published content and may remove content that
          violates law or policy; takedown requests can be sent to{" "}
          <a
            href={`mailto:${BRAND.grievanceEmail}`}
            className="underline underline-offset-4"
          >
            {BRAND.grievanceEmail}
          </a>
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
          In accordance with Indian law, complaints may be addressed to our
          Grievance Officer at{" "}
          <a
            href={`mailto:${BRAND.grievanceEmail}`}
            className="underline underline-offset-4"
          >
            {BRAND.grievanceEmail}
          </a>
          . We acknowledge complaints within 48 hours and resolve them within
          the timelines prescribed by applicable rules.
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
