import Link from "next/link";
import { notFound } from "next/navigation";

import { BillingDetailsForm, PurchaseOrderForm } from "@/components/billing/billing-details-form";
import { ProformaList } from "@/components/billing/proforma-list";
import { Pill } from "@/components/shared";
import { requirePlatformAdmin } from "@/lib/auth/session";
import {
  bankAccountFrom,
  billingDetailsOf,
  buyerFrom,
  contractDescription,
  proformaBlockers,
} from "@/lib/commerce/billing-details";
import { supplierFrom } from "@/lib/commerce/gst";
import { getPlatformSettings } from "@/lib/commerce/pricing";
import { db } from "@/lib/db";
import { contractState, owedMinor, startedEarly } from "@/lib/enterprise/contract-state";
import { settledMinor } from "@/lib/enterprise/credit-math";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { formatMoney } from "@/lib/money";
import { parseUuidParam } from "@/lib/route-params";

import { TenantReviewButtons } from "../../tenants/tenant-review-buttons";
import { LicenseAdminButtons } from "../license-admin-buttons";
import { ProformaButtons } from "./proforma-buttons";

export const metadata = { title: "Contract" };

const CARD = "space-y-4 rounded-2xl border border-border bg-card p-5";
const rupees = (minor: bigint | null) => (minor === null ? undefined : Number(minor) / 100);

export default async function AdminContractPage({
  params,
}: {
  params: Promise<{ licenseId: string }>;
}) {
  await requirePlatformAdmin();
  const { licenseId } = await params;
  const [contract, settings] = await Promise.all([
    db.orgLicense.findUnique({
      where: { id: parseUuidParam(licenseId) },
      include: {
        organization: true,
        program: { select: { title: true } },
        payments: {
          where: { status: "CAPTURED" },
          orderBy: { capturedAt: "desc" },
          include: { invoices: { select: { number: true } } },
        },
        proformas: {
          orderBy: { number: "desc" },
          include: { replacedBy: { select: { number: true } } },
        },
      },
    }),
    getPlatformSettings(),
  ]);
  if (!contract) notFound();

  const now = new Date();
  const { organization } = contract;
  const open = contract.proformas.find((p) => !p.cancelledAt) ?? null;
  const settled = settledMinor(contract.payments);
  const facts = { ...contract, settledMinor: settled, dueAt: open?.dueAt ?? null };
  const owed = owedMinor(facts);
  const state = contractState(facts, now);
  const running = contract.status === "DRAFT" || contract.status === "ACTIVE";
  const blockers =
    running || (contract.status === "EXPIRED" && startedEarly(contract))
      ? proformaBlockers({
          valueConfirmed: contract.confirmedValueMinor !== null,
          owedMinor: owed,
          supplierKnown: supplierFrom(settings) !== null,
          bankKnown: bankAccountFrom(settings) !== null,
          gstRegistered: settings.gstRegistered,
          buyer: buyerFrom(organization),
          legalName: organization.legalName,
        })
      : ["This contract is over, so nothing can be asked for it."];

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/admin/licenses"
          className="text-muted-foreground hover:text-foreground text-sm"
        >
          ← Contracts
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
            {organization.displayName}
          </h1>
          <Pill tone={state.tone}>{state.label}</Pill>
        </div>
        <p className="text-muted-foreground mt-1 text-sm">
          {contractDescription(contract)}
          {contract.contractRef ? ` · ${contract.contractRef}` : ""}
        </p>
        <p className="mt-2 text-sm">
          {contract.confirmedValueMinor !== null
            ? `Worth ${formatMoney(contract.confirmedValueMinor)}, settled ${formatMoney(settled)}, left to pay ${formatMoney(owed)}.`
            : contract.contractValueMinor
              ? `They proposed ${formatMoney(contract.contractValueMinor)}. Confirm the value first.`
              : "Confirm what it is worth first."}
        </p>
        {[contract.activationOverrideReason, contract.notes].map((text, i) =>
          text ? (
            <p key={i} className="text-muted-foreground mt-1 text-xs whitespace-pre-line">
              {text}
            </p>
          ) : null,
        )}
      </div>

      <LicenseAdminButtons
        tenantSlug={organization.slug}
        licenseId={contract.id}
        status={contract.status}
        takesPayment={running || startedEarly(contract)}
        isPool={contract.kind === "CREDIT_POOL"}
        valueRupees={rupees(contract.confirmedValueMinor ?? contract.contractValueMinor)}
        owedRupees={rupees(owed)}
        allowanceRupees={Number(contract.creditAllowanceMinor) / 100}
        dueOn={open && open.dueAt > now ? formatIstDate(open.dueAt) : null}
      />

      <section className={CARD}>
        <div>
          <h2 className="text-base font-extrabold">Proforma invoices</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            The request for payment they need before they can pay. The invoice follows by itself
            when you record the payment.
          </p>
        </div>
        <ProformaList proformas={contract.proformas} />
        {open?.sentAt && (
          <p className="text-muted-foreground text-sm">
            {open.number} was emailed on {formatIstDateTime(open.sentAt)}
            {open.remindedAt ? `, with a reminder on ${formatIstDateTime(open.remindedAt)}` : ""}.
          </p>
        )}
        <ProformaButtons
          licenseId={contract.id}
          blockers={blockers}
          open={
            open && {
              id: open.id,
              number: open.number,
              sent: open.sentAt !== null,
              canWithdraw: contract.status === "DRAFT",
              paid: owed === 0n,
            }
          }
        />
      </section>

      <section className={CARD}>
        <h2 className="text-base font-extrabold">Payments</h2>
        {contract.payments.length === 0 ? (
          <p className="text-muted-foreground text-sm">None recorded yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {contract.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap justify-between gap-2">
                <span className="text-muted-foreground">
                  {p.capturedAt && formatIstDate(p.capturedAt)} · {p.providerPaymentRef} ·{" "}
                  {p.invoices.map((i) => i.number).join(", ") || "no invoice"}
                </span>
                <span className="font-bold">
                  {formatMoney(p.amountMinor)}
                  {p.taxDeductedMinor > 0n &&
                    ` received, ${formatMoney(p.taxDeductedMinor)} tax deducted`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={CARD}>
        <h2 className="text-base font-extrabold">Billing details</h2>
        <PurchaseOrderForm
          tenantSlug={organization.slug}
          licenseId={contract.id}
          purchaseOrderRef={contract.purchaseOrderRef}
        />
        <BillingDetailsForm
          tenantSlug={organization.slug}
          details={billingDetailsOf(organization)}
        />
      </section>

      <section className={CARD}>
        <div>
          <h2 className="text-base font-extrabold">
            Suspend {organization.displayName} ({organization.status.toLowerCase()})
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Suspending closes their portal and stops new students and payments on all their
            contracts. Students who have started keep going; to end that, cancel the contract.
          </p>
        </div>
        <TenantReviewButtons tenantId={organization.id} />
      </section>
    </div>
  );
}
