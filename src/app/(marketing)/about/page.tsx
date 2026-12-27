import Link from "next/link";

import { CompanyName } from "@/components/marketing/company-details";
import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { BRAND } from "@/lib/brand";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/consent/notices";

export const metadata = {
  title: "About Us",
  description: `What ${BRAND.name} is, what it sells and who runs it.`,
};

const LINK = "underline underline-offset-4";

export default function AboutPage() {
  return (
    <LegalShell title="About Us" effectiveDate={LEGAL_EFFECTIVE_DATE}>
      <LegalSection heading="What we do">
        <p>
          {BRAND.name} is an online learning platform. The result is work that
          somebody has checked, not only a video that was watched.
        </p>
        <ul>
          <li>
            <Link href="/courses" className={LINK}>
              Courses
            </Link>{" "}
            that you take at your own pace, or live with a group.
          </li>
          <li>
            <Link href="/projects" className={LINK}>
              Projects
            </Link>{" "}
            that you build on your own. A mentor reviews your work and gives the final
            marking.
          </li>
          <li>
            Credentials for what you finish, with a public page where{" "}
            <Link href="/verify" className={LINK}>
              anyone who has the code
            </Link>{" "}
            can check them.
          </li>
        </ul>
        <p>
          You can buy for yourself, or your college or company can buy for its people. A
          project is training that is paid for. It is not a job or work experience with a
          company, and we don&rsquo;t promise a job.
        </p>
      </LegalSection>
      <LegalSection heading="Who runs it">
        <p>
          {BRAND.name} is run by <CompanyName />. Address, phone numbers and email addresses are on
          the{" "}
          <Link href="/contact" className={LINK}>
            contact page
          </Link>
          .
        </p>
      </LegalSection>
    </LegalShell>
  );
}
