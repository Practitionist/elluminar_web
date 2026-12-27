import { requirePlatformAdmin } from "@/lib/auth/session";
import { bankHoldMessage, bankHoldUntil } from "@/lib/commerce/billing-details";
import { getPlatformSettings } from "@/lib/commerce/pricing";

import { BankDetailsForm } from "./bank-details-form";
import { PublicDetailsSections } from "./public-details-sections";
import { TrialLimitsForm } from "./trial-limits-form";
import { VideoLimitsForm } from "./video-limits-form";

export const metadata = { title: "Company details" };

export default async function AdminCompanyPage() {
  await requirePlatformAdmin();
  const s = await getPlatformSettings();
  const heldUntil = bankHoldUntil(s, new Date());

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Company details
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Shown to everyone on the contact page, in the footer and on the legal pages. The legal name,
          address, CIN, website, support email and mobile number are also printed on every new
          proforma and invoice; documents that exist already do not change. GSTIN:{" "}
          {s.gstRegistered ? s.sellerGstin : "not registered for GST"}.
        </p>
      </div>
      <PublicDetailsSections settings={s} />
      <section className="border-border bg-card space-y-4 rounded-2xl border p-5">
        <div>
          <h2 className="text-base font-extrabold">Bank account for contract payments</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            {s.bankAccountNumber
              ? "Colleges and companies pay into this account. After a change every member of staff is emailed, and no proforma goes out for 24 hours."
              : "Not set yet. No proforma can be issued until it is."}
          </p>
          {heldUntil && <p className="mt-2 text-sm font-bold">{bankHoldMessage(heldUntil)}</p>}
        </div>
        <BankDetailsForm
          details={{
            bankAccountName: s.bankAccountName,
            bankName: s.bankName,
            bankAccountNumber: s.bankAccountNumber,
            bankIfsc: s.bankIfsc,
          }}
        />
      </section>
      <section className="border-border bg-card space-y-4 rounded-2xl border p-5">
        <div>
          <h2 className="text-base font-extrabold">Limits of a free trial</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Nobody can go above them when making a trial. We pay the mentors of every project in it.
          </p>
        </div>
        <TrialLimitsForm maxStudents={s.trialMaxStudents} maxDays={s.trialMaxDays} />
      </section>
      <section className="border-border bg-card space-y-4 rounded-2xl border p-5">
        <div>
          <h2 className="text-base font-extrabold">Uploaded video</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            The video host bills by the minute, stored and watched. A studio at its limit can&apos;t
            upload more. Watching never stops: you are told in the app when a month gets near the
            number.
          </p>
        </div>
        <VideoLimitsForm
          studioMinutes={s.videoStudioMinutes}
          monthlyMinutes={s.videoMonthlyMinutes}
        />
      </section>
    </div>
  );
}
