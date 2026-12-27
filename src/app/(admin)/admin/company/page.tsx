import { DetailsList } from "@/components/billing/details-list";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { bankHoldMessage, bankHoldUntil } from "@/lib/commerce/billing-details";
import { getPlatformSettings } from "@/lib/commerce/pricing";

import { BankDetailsForm } from "./bank-details-form";
import { TrialLimitsForm } from "./trial-limits-form";

export const metadata = { title: "Company details" };

export default async function AdminCompanyPage() {
  await requirePlatformAdmin();
  const s = await getPlatformSettings();
  const heldUntil = bankHoldUntil(s, new Date());
  const printed: Array<[string, string | null]> = [
    ["Legal name", s.sellerLegalName],
    ["Address", s.sellerAddress],
    ["CIN", s.sellerCin],
    ["Email", s.sellerEmail],
    ["Phone", s.sellerPhone],
    ["Website", s.sellerWebsite],
    ["GSTIN", s.gstRegistered ? s.sellerGstin : "not registered for GST"],
  ];

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Company details
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          What proformas and invoices say about us. Documents that exist already do not change.
        </p>
      </div>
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
      <section className="border-border bg-card rounded-2xl border p-5">
        <h2 className="text-base font-extrabold">As printed</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Set when the database is set up, not on this page.
        </p>
        <div className="mt-4">
          <DetailsList rows={printed} />
        </div>
      </section>
    </div>
  );
}
