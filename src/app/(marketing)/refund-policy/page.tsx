import Link from "next/link";

// A lawyer still has to check this page before live payments (issue #32).
import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { BRAND } from "@/lib/brand";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/consent/notices";

export const metadata = {
  title: "Refund & Cancellation Policy",
  description: `When a ${BRAND.name} purchase can be refunded, and how to ask.`,
};

export default function RefundPolicyPage() {
  return (
    <LegalShell
      title="Refund & Cancellation Policy"
      effectiveDate={LEGAL_EFFECTIVE_DATE}
    >
      <LegalSection heading="The short version">
        <p>
          Courses and cohort seats have a refund window that starts on the day
          of purchase: <strong>14 days</strong>, unless the course page gives a
          different number. It closes early once you have used a meaningful part
          of what you bought. A project gives you a full refund until it starts,
          at your kickoff, and half until your mentor gives the first review.
          After that there is no refund, unless we fail to deliver. A course or a
          cohort seat is refunded whole, never in part. Refunds go to the original
          payment method and come with a credit note.
        </p>
      </LegalSection>

      <LegalSection heading="Courses (self-paced)">
        <ul>
          <li>Refundable within the refund window.</li>
          <li>
            Not refundable once <strong>more than 30%</strong> of the lessons
            are completed.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="Cohort seats (live programs)">
        <ul>
          <li>
            Refundable within the refund window, and only{" "}
            <strong>until the cohort starts</strong>. The 30% rule applies here
            too.
          </li>
          <li>
            If a cohort is cancelled or moved, no refund is made automatically.
            Write to us and we will handle it by hand.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="Mentor-guided projects">
        <ul>
          <li>
            <strong>Full refund until the project starts.</strong> It starts at
            your kickoff time, however long ago you bought it.
          </li>
          <li>
            <strong>Half after that</strong>, until your mentor gives the first
            review of your work. Half means half of what you paid for the
            project after discounts. A step you check yourself is not a review.
          </li>
          <li>
            <strong>No refund once the first review is given</strong>, unless we
            fail to deliver, as below.
          </li>
          <li>
            <strong>If your mentor misses the kickoff</strong>, you can ask for a
            full refund again until a new kickoff has been held. Your deadline
            moves by the time you lost.
          </li>
          <li>
            <strong>If you miss the kickoff</strong>, you get one new call for
            free. Your refund and your deadline stay as they were.
          </li>
          <li>
            <strong>If your mentor becomes unavailable</strong>, we find you a
            replacement within 7 days and extend your deadline by the time you
            lost. If we can&rsquo;t, you can choose a full refund of the project.
          </li>
          <li>
            What counts is the moment you ask, not the moment we decide. Work on
            the project stops while we decide, and a refund, also of half, ends
            the project.
          </li>
          <li>
            If a college or a company gave you the project, you paid nothing for
            it yourself, so there is nothing to refund to you.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="Subscriptions">
        <ul>
          <li>
            Cancel anytime from billing settings; access continues until the
            end of the paid period. Cancel before your renewal date to avoid the
            next charge.
          </li>
          <li>
            Subscription charges, the first one included, have no refund request
            in your dashboard. If you were charged by mistake, write to us.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="How to request a refund">
        <p>
          Go to <strong>Orders → Request refund</strong> in your dashboard —
          the rules above are checked when you ask, and then a person reviews the
          request. Approved refunds go back to your original payment method,
          typically within 5–7 business days depending on your bank, with a
          credit note against the original invoice.
        </p>
      </LegalSection>

      <LegalSection heading="Exceptions">
        <p>
          We may refund outside these rules at our discretion (for example,
          duplicate payments, billing errors, or verified technical issues that
          prevented access). Fraudulent or abusive refund patterns (repeat
          purchase-consume-refund cycles) may result in refusal and account
          review. Questions? Reach us via the{" "}
          <Link href="/contact" className="underline underline-offset-4">
            contact page
          </Link>
          . If you don&rsquo;t agree with a decision, send a complaint on the{" "}
          <Link href="/complaints" className="underline underline-offset-4">
            complaints page
          </Link>
          : it is answered within one month.
        </p>
      </LegalSection>
    </LegalShell>
  );
}
