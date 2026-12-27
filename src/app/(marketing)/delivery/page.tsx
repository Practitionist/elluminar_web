import Link from "next/link";

import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { BRAND } from "@/lib/brand";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/consent/notices";

export const metadata = {
  title: "Delivery Policy",
  description: `How and when you get what you buy on ${BRAND.name}. Nothing is shipped.`,
};

export default function DeliveryPage() {
  return (
    <LegalShell title="Delivery Policy" effectiveDate={LEGAL_EFFECTIVE_DATE}>
      <LegalSection heading="Nothing is shipped">
        <p>
          Everything we sell is used online, in your account. There are no parcels
          and no delivery charges.
        </p>
      </LegalSection>
      <LegalSection heading="When you get it">
        <ul>
          <li>
            <strong>A course</strong> opens in your account once your payment is
            confirmed. That usually takes a few moments.
          </li>
          <li>
            <strong>A cohort seat</strong> is yours once your payment is confirmed.
            Classes are held at the times shown in your account, from the
            cohort&rsquo;s start date.
          </li>
          <li>
            <strong>A project</strong> appears in your account once your payment is
            confirmed. It starts at your kickoff, a call with your mentor whose time
            you see there.
          </li>
          <li>
            <strong>A credential</strong> is issued in your account when you finish
            the course, or pass the project.
          </li>
        </ul>
      </LegalSection>
      <LegalSection heading="If it doesn’t open">
        <p>
          If you have paid and don&rsquo;t see it after an hour, write to support (
          <Link href="/contact" className="underline underline-offset-4">
            contact page
          </Link>
          ) with your order ID. The{" "}
          <Link href="/refund-policy" className="underline underline-offset-4">
            refund policy
          </Link>{" "}
          covers purchases that you can&rsquo;t open because of a fault on our side.
        </p>
      </LegalSection>
    </LegalShell>
  );
}
