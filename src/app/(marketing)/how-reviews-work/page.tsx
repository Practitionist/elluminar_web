import Link from "next/link";

import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { BRAND } from "@/lib/brand";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/consent/notices";
import {
  AVERAGE_FROM,
  REVIEW_MAX,
  REVIEW_MIN,
  REVIEW_REASONS,
  REVIEW_REMOVAL_REASONS,
  REVIEW_VERSION_DAYS,
} from "@/lib/reviews/rules";

export const metadata = {
  title: "How reviews work",
  description: `Who can review a course or project on ${BRAND.name}, what we check, and what we take down.`,
};

/** The rules that src/lib/reviews and /admin/reviews follow. Its wording waits for the owner. */
export default function HowReviewsWorkPage() {
  return (
    <LegalShell title="How reviews work" effectiveDate={LEGAL_EFFECTIVE_DATE}>
      <LegalSection heading="Who can write one">
        <ul>
          <li>
            Someone who took the course and finished at least a third of it, or who did the project and got the final marking
            of their mentor, whether they passed or not.
          </li>
          <li>One review for each person and each course or project. Its writer can change or delete it at any time.</li>
          <li>
            Not our staff, not anyone who belongs or belonged to the studio, and not a mentor of the project. If the writer of
            a review joins them later, the review is no longer shown or counted.
          </li>
        </ul>
        <p>Nobody gets anything for a review. We ask once by email, a week after someone has finished.</p>
      </LegalSection>

      <LegalSection heading="What a review shows">
        <ul>
          <li>
            1 to 5 stars and a text of {REVIEW_MIN} to {REVIEW_MAX} characters.
          </li>
          <li>
            A short name such as &ldquo;Asha M.&rdquo;, only if the writer chose that. Otherwise &ldquo;A student&rdquo;.
          </li>
          <li>
            How the writer came to it: bought it, took part with a membership, through an organisation, or for free. An
            organisation is a college or company that paid or had a free trial.
          </li>
          <li>
            &ldquo;Passed&rdquo; on a project, only if the writer chose to show it and it is true. If it is missing, that says
            nothing: we never show that somebody did not pass.
          </li>
          <li>If the purchase was refunded later, the review stays and says so.</li>
        </ul>
      </LegalSection>

      <LegalSection heading="Order and average">
        <ul>
          <li>The newest review comes first, whatever its stars. A changed review keeps its place.</li>
          <li>We show the average and the number of reviews from {AVERAGE_FROM} reviews on. Every review shown counts the same.</li>
        </ul>
      </LegalSection>

      <LegalSection heading="What we check">
        <p>
          A review goes online at once. The one exception: a program looks for insults, phone numbers and email addresses in
          the text. If it finds one, a person on our staff reads the review first. The program sees only the text, never the
          stars.
        </p>
      </LegalSection>

      <LegalSection heading="What we take down">
        <p>Only a person decides this, and only for one of these reasons:</p>
        <ul>
          {REVIEW_REASONS.map((reason) => (
            <li key={reason}>{REVIEW_REMOVAL_REASONS[reason]}.</li>
          ))}
        </ul>
        <p>
          A bad opinion is not a reason. The writer is told the reason and can write a new review, or complain on the{" "}
          <Link href="/complaints" className="underline underline-offset-4">
            complaints page
          </Link>
          . If the complaint is right, the review comes back. After we took a review down, our staff read the writer&apos;s next
          text before it goes online. Anyone signed in can report a review.
        </p>
      </LegalSection>

      <LegalSection heading="The studio's answer">
        <p>
          The studio can answer each review once, in public. It can&rsquo;t delete or hide a review. We remove an answer for
          the same reasons as a review.
        </p>
      </LegalSection>

      <LegalSection heading="What we keep">
        <p>
          When a review is changed or deleted, we keep the old text for {REVIEW_VERSION_DAYS} days in case of a complaint. It
          is not public, and then it is deleted.
        </p>
      </LegalSection>
    </LegalShell>
  );
}
