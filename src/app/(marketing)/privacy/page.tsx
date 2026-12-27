import Link from "next/link";

import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { BRAND } from "@/lib/brand";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/consent/notices";

export const metadata = {
  title: "Privacy Policy",
  description: `Privacy Policy for ${BRAND.name} — how we collect, use, and protect your personal data under the DPDP Act, 2023.`,
};

export default function PrivacyPage() {
  return (
    <LegalShell title="Privacy Policy" effectiveDate={LEGAL_EFFECTIVE_DATE}>
      <LegalSection heading="1. Scope">
        <p>
          This policy explains how {BRAND.legalEntity} (&ldquo;{BRAND.name}
          &rdquo;) processes personal data as a Data Fiduciary under
          India&rsquo;s Digital Personal Data Protection Act, 2023 (DPDP Act),
          and other applicable law. It covers learners, creators, mentors, and
          visitors.
        </p>
      </LegalSection>

      <LegalSection heading="2. What we collect">
        <ul>
          <li>
            <strong>Account data</strong> — name, email, password hash,
            timezone, and a phone number or profile details if you give them.
          </li>
          <li>
            <strong>Age confirmation and consent records</strong> — the date and
            time you confirmed you are 18 or older, and which version of the
            Terms and of this policy you accepted, with the exact words you were
            shown. We don&rsquo;t ask for your date of birth.
          </li>
          <li>
            <strong>Learning data</strong> — enrollments, lesson progress, quiz
            attempts, project submissions, mentor reviews, credentials.
          </li>
          <li>
            <strong>Commerce data</strong> — orders, invoices, subscription
            status, refund requests. Card and banking details are processed by
            our payment partner (Razorpay) and never stored by us.
          </li>
          <li>
            <strong>Organisation data</strong> — if your college or company
            invites you, the email address it typed, whether you accepted or
            declined, which version of the notice in section 4 you were shown,
            and your progress in what it pays for.
          </li>
          <li>
            <strong>Technical data</strong> — IP address, device and log
            information, cookies (see section 7), and error diagnostics.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="3. Why we process it">
        <p>
          We process personal data to provide the service you signed up for
          (contract), with your consent for optional diagnostics (section 7),
          and to meet legal obligations (invoices, accounting records). We
          don&rsquo;t send marketing email, publish portfolios, or offer your profile
          to employers. We do not sell personal data.
        </p>
      </LegalSection>

      <LegalSection heading="4. Who we share it with">
        <ul>
          <li>
            <strong>Processors</strong> — Supabase (database and storage),
            Vercel (hosting), Razorpay (payments), Resend (transactional
            email), Sentry (error monitoring), Upstash (rate limiting), and
            Fermion (video and live classes, where a course uses them). If you
            sign in with Google, Google tells us your name and email.
          </li>
          <li>
            <strong>Creators and mentors</strong> — see your progress and
            submissions for content you enrolled in with them.
          </li>
          <li>
            <strong>Your college or company</strong> — if you accept its
            invitation, its administrators see your name, the email address of
            your account, your role and the day your seat became active; the
            programs and groups it puts you in, and how you stand in each program
            (enrolled, in progress, completed and when, or dropped); how far you are in the courses it pays for,
            whether you finished them, whether your access is open or has ended,
            and whether you were active this week, this month or not, never the
            exact time; whether each project in its programs is not started, in
            progress, passed or not completed, without being told whether you
            did not pass or it was stopped; and what you chose with its credit,
            when, and what it cost. They don&rsquo;t see your quiz answers or
            scores, the work you hand in, your marks, what a mentor writes to
            you, your appeals, or what you buy yourself, except that a course you
            already own counts as done in their program once you complete it.
            Your progress in a course includes what you did before they paid for
            it, also through another college or company. If two of them pay for the same course at the same time, both see the
            same progress. We show you this before you accept, and you can read
            it again in your account under College or company. After you leave,
            they can still download the record of what they paid for, with your
            name and email address as they were on the day you left, and they see
            your progress in what you chose with their credit until that credit
            ends.
          </li>
          <li>
            <strong>Public pages</strong> — a credential verification page can be
            viewed by anyone who has its code or link. To change or hide what is
            public about you, write to us (section 5).
          </li>
        </ul>
        <p>
          When a college or company gives us your address to invite you, we send
          its invitation and at most two reminders of it, about three and ten
          days later, whether or not you have an account. Every reminder has a
          link that stops them without signing in. If you don&rsquo;t accept,
          the college or company sees only the address it typed and that you
          have not accepted, that you declined, or that the reminders were
          stopped. Stopping them stops nothing else: if it invites you again, we
          send that one invitation, without reminders.
        </p>
      </LegalSection>

      <LegalSection heading="5. Your rights (DPDP Act)">
        <p>
          You may access, correct, and erase your data, withdraw consent for
          optional processing, and nominate a person to exercise these rights on
          your behalf. There is no self-service export or erasure tool yet: we
          handle each request by hand. Erasure removes or overwrites your
          personal identifiers, while records we must retain (e.g.,
          invoices) are kept as law requires. To exercise any right, write to{" "}
          <a
            href={`mailto:${BRAND.grievanceEmail}`}
            className="underline underline-offset-4"
          >
            {BRAND.grievanceEmail}
          </a>
          . If unsatisfied, you may escalate to the Data Protection Board of
          India.
        </p>
      </LegalSection>

      <LegalSection heading="6. Retention">
        <p>
          Account and learning data is kept while your account exists. Nothing
          is deleted on a timer yet: we remove it by hand when you ask
          (section 5). Financial records (orders, invoices, ledgers) are kept
          for the period Indian tax and company law requires, even after an
          erasure request.
        </p>
      </LegalSection>

      <LegalSection heading="7. Cookies">
        <p>
          We use strictly necessary cookies for sign-in sessions, your cart and
          your cookie choice. We have no analytics or advertising cookies.
        </p>
        <p>
          We record sessions only if you choose to accept all cookies in the
          banner. A recording shows how a page behaved in your browser, so that we
          can fix faults; the text and everything you type are masked. It goes to
          Sentry, our error monitor. Recording stops when you withdraw your
          consent, which you can do anytime from{" "}
          <strong>Cookie settings</strong> in the footer.
        </p>
        <p>
          Error reports are sent whatever you choose, because we need them to
          keep the site working. They leave out passwords, cookies and the
          contents of what you submit.
        </p>
      </LegalSection>

      <LegalSection heading="8. Security">
        <p>
          Data is encrypted in transit, access depends on your role, card
          details are handled by Razorpay, and most administrative actions are
          written to an audit log. No system is perfectly secure; we notify
          affected users and the Data Protection Board of breaches as the DPDP
          Act requires.
        </p>
      </LegalSection>

      <LegalSection heading="9. Age">
        <p>
          The platform is for people aged 18 and over. We have no way to record
          a parent&rsquo;s consent yet, so we ask before an account can be used, and
          we keep the answer to show that we asked. If you answer no on the
          sign-up form, no account is created and nothing you typed is saved. If
          you sign in with Google, the account is created from your Google name
          and email before we can ask; it can&rsquo;t be used until you answer yes,
          and a no is not recorded: you can delete the account there and then,
          unless it holds records we must keep. A company or university that lists you
          confirms to us that you are 18 or older, and we log that it did.
        </p>
        <p>
          The record of a yes and of what you accepted is added to, never
          edited. If you believe someone younger has an account, tell us and we
          will remove it.
        </p>
      </LegalSection>

      <LegalSection heading="10. Contact and changes">
        <p>
          Grievance Officer:{" "}
          <a
            href={`mailto:${BRAND.grievanceEmail}`}
            className="underline underline-offset-4"
          >
            {BRAND.grievanceEmail}
          </a>{" "}
          ·{" "}
          <Link href="/contact" className="underline underline-offset-4">
            all contact details
          </Link>
          . We will notify you of material changes to this policy before they
          take effect.
        </p>
      </LegalSection>
    </LegalShell>
  );
}
