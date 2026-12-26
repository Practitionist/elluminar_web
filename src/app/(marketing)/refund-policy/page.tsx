import Link from "next/link";

import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { BRAND } from "@/lib/brand";

export const metadata = {
  title: "Refund & Cancellation Policy",
  description: `When a ${BRAND.name} purchase can be refunded, and how to ask.`,
};

export default function RefundPolicyPage() {
  return (
    <LegalShell
      title="Refund & Cancellation Policy"
      effectiveDate="26 December 2026"
    >
      <LegalSection heading="The short version">
        <p>
          Courses and cohort seats have a refund window that starts on the day
          of purchase: <strong>14 days</strong>, unless the course page gives a
          different number. It closes early once you have used a meaningful part
          of what you bought. Projects are refundable until your mentor kickoff
          is scheduled. A refund is for the whole item, goes to the original payment
          method, and comes with a GST credit note.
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
            Refundable until <strong>a mentor is assigned and your kickoff
            is scheduled</strong>, however long ago you bought it.
          </li>
          <li>
            From that moment mentor time is committed to you, and the purchase is
            no longer refundable, even if the kickoff call is still ahead.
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
          credit note against the original tax invoice.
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
          .
        </p>
      </LegalSection>
    </LegalShell>
  );
}
