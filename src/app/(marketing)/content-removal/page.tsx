import Link from "next/link";

import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { BRAND } from "@/lib/brand";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/consent/notices";

export const metadata = {
  title: "Content Removal",
  description: `What ${BRAND.name} takes down, who can ask for it, and how fast it is decided.`,
};

/** The rule staff follow for `/admin/moderation` and `/admin/complaints`. The times are in src/lib/complaints/deadlines.ts. */
export default function ContentRemovalPage() {
  return (
    <LegalShell title="Content Removal" effectiveDate={LEGAL_EFFECTIVE_DATE}>
      <LegalSection heading="What this covers">
        <p>
          Everything on this site: courses, projects, files, public pages, and
          questions and replies that people write. Our staff check a course or a
          project before it is published. This rule says what happens when
          something should not be here.
        </p>
      </LegalSection>

      <LegalSection heading="What we refuse or take down">
        <ul>
          <li>Private or sexual pictures of a person, real or faked.</li>
          <li>Someone pretending to be another person or organisation.</li>
          <li>Content that uses someone else&rsquo;s work without the right to.</li>
          <li>Content that is against the law in India, or that a court or the government orders us to remove.</li>
          <li>Personal data of someone who did not agree to it being shown.</li>
          <li>Harassment, hate, threats and fraud.</li>
          <li>A course or project that says something untrue about what the buyer gets.</li>
        </ul>
        <p>We don&rsquo;t take something down only because it is critical of us or of a mentor.</p>
      </LegalSection>

      <LegalSection heading="How to ask">
        <p>
          Use the{" "}
          <Link href="/complaints" className="underline underline-offset-4">
            complaints page
          </Link>
          . Give the link, say what is wrong, and say why you may ask: for example,
          that you are the person in the picture, or that you made the work. For an
          order of a court or of the government, choose that in the form and give its
          number and date. You don&rsquo;t need an account.
        </p>
      </LegalSection>

      <LegalSection heading="How fast">
        <p>
          A person reads your request, decides, and takes the content down by hand as
          fast as they can. The times the law sets are what we aim for:
        </p>
        <ul>
          <li>
            <strong>A private or faked picture, or someone posing as you:</strong> 2
            hours.
          </li>
          <li>
            <strong>An order of a court or of the government:</strong> 3 hours.
          </li>
          <li>
            <strong>Anything else you ask us to take down:</strong> 24 hours to confirm that we
            have read it, and 36 hours to decide.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="What happens then">
        <ul>
          <li>A person decides, not a program.</li>
          <li>You are told what we decided and why.</li>
          <li>
            If someone else put it here, they can ask us why it was taken down, and send
            a complaint of their own.
          </li>
          <li>
            If something you paid for is taken down and you can no longer use it, write
            to us and we will handle it by hand.
          </li>
          <li>If the same person does it again, we may suspend their account.</li>
        </ul>
      </LegalSection>
    </LegalShell>
  );
}
