import Link from "next/link";

import { CompanyDetail, CompanyName } from "@/components/marketing/company-details";
import { LegalSection, LegalShell } from "@/components/marketing/legal-shell";
import { BRAND } from "@/lib/brand";
import { getCompanyDetails } from "@/lib/company";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/consent/notices";

export const metadata = {
  title: "Privacy Policy",
  description: `Privacy Policy for ${BRAND.name} — how we collect, use, and protect your personal data under the DPDP Act, 2023.`,
};

export default async function PrivacyPage() {
  const company = await getCompanyDetails();
  return (
    <LegalShell title="Privacy Policy" effectiveDate={LEGAL_EFFECTIVE_DATE}>
      <LegalSection heading="1. Scope">
        <p>
          This policy explains how <CompanyName /> (&ldquo;{BRAND.name}
          &rdquo;) processes personal data as a Data Fiduciary under
          India&rsquo;s Digital Personal Data Protection Act, 2023 (DPDP Act),
          and other applicable law. The main duties of that Act start on 13 May
          2027. This policy covers students, instructors, authors, mentors, the
          people who run a college or company account, and visitors.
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
            attempts, project submissions, mentor reviews, marks, appeals,
            questions and replies in a course, credentials.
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
            <strong>Complaints</strong> — your name, your email address, what you
            wrote and what we answered, also when you have no account.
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
            <strong>Instructors, authors and mentors</strong> — see your progress
            and submissions for content you enrolled in with them.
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
            <strong>Public pages</strong> — the page of a course or project names
            the people who teach or wrote it only if they agreed, and they can take
            that back at any time in their account. It shows only their name. The
            page of a credential can be seen by anyone who has its code or link. It shows your name, the title, who
            issued it and when, any grade on it, and whether it is valid or
            revoked. For a project it also shows the start of the brief, what was
            marked and how much each part counts, your scores and overall result,
            the date of the final marking, and how many mentor reviews the project
            includes. You can hide the scores and the result, on the page of
            the project in your account; the public page then says that you chose
            to. The mentor
            is named only if they agreed, and can take that back. It never shows
            your work, what the mentor wrote, or an email address. If your
            personal data is erased, your name is taken off. To change anything
            else that is public about you, write to us (section 5).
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
          invoices) are kept as law requires. To exercise any right, use our{" "}
          <Link href="/complaints" className="underline underline-offset-4">
            complaints page
          </Link>{" "}
          and choose &ldquo;My personal data or my account&rdquo;. You get an
          answer within one month. From 13 May 2027 you can also complain to the
          Data Protection Board of India if our answer does not satisfy you.
        </p>
      </LegalSection>

      <LegalSection heading="6. Retention">
        <p>
          Account and learning data is kept while your account exists. We remove
          it by hand when you ask (section 5). Some data is deleted by itself:
        </p>
        <ul>
          <li>
            the IP address and browser behind an entry in our log of important
            actions: after 90 days. The entry itself stays, without a name or an address;
          </li>
          <li>reminder emails we stored to send them: 30 days after their time;</li>
          <li>
            a complaint: 2 years after we answered it, because you can go to a
            consumer commission for that long. One we closed as not a complaint:
            after 90 days.
          </li>
        </ul>
        <p>
          Financial records (orders, invoices, ledgers) are kept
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
          When you choose a password, we check whether it is known from a data
          breach on another site, and refuse it if it is. Only the first five
          characters of a scrambled form of it (a SHA-1 hash) are sent to the
          service Have I Been Pwned: never the password, your name or your
          address. If the service does not answer, the password is accepted.
        </p>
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
          unless it holds records we must keep. A college or company that lists you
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
          <CompanyDetail details={company} field="grievanceOfficerName" />, email:{" "}
          <CompanyDetail details={company} field="grievanceEmail" /> ·{" "}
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
