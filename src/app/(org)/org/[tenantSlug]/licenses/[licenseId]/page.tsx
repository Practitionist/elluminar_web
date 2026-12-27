import Link from "next/link";
import { notFound } from "next/navigation";

import { PurchaseOrderForm } from "@/components/billing/billing-details-form";
import { ProformaList } from "@/components/billing/proforma-list";
import { StatCard } from "@/components/dashboard/stat-card";
import { InvoiceLinks, Pill } from "@/components/shared";
import { hasOrgRole } from "@/lib/auth/roles";
import { requireOrgTenant } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { contractState } from "@/lib/enterprise/contract-state";
import { licenseFundsMinor, poolBalanceMinor, settledMinor } from "@/lib/enterprise/credit-math";
import { shownPerson, shownPersonSelect } from "@/lib/enterprise/organization-view";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";
import { parseUuidParam } from "@/lib/route-params";

export const metadata = { title: "Contract" };

export default async function LicenseDetailPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; licenseId: string }>;
}) {
  const { tenantSlug, licenseId: rawLicenseId } = await params;
  const { tenant, membership } = await requireOrgTenant(tenantSlug, ["ORG_OWNER", "ORG_ADMIN"]);

  const licenseId = parseUuidParam(rawLicenseId);
  const license = await db.license.findFirst({
    where: { id: licenseId, organizationId: tenant.id },
    include: {
      _count: { select: { scopeItems: true } },
      program: { select: { title: true } },
      payments: {
        orderBy: { createdAt: "desc" },
        include: {
          invoices: {
            orderBy: { issuedAt: "asc" },
            select: { id: true, number: true, kind: true, voidedAt: true },
          },
        },
      },
      proformas: {
        orderBy: { number: "desc" },
        include: { replacedBy: { select: { number: true } } },
      },
      seatsAssigned: {
        select: { status: true },
      },
      redemptions: {
        orderBy: { createdAt: "desc" },
        include: {
          user: { select: shownPersonSelect(tenant.id) },
          course: { select: { title: true } },
          project: { select: { title: true } },
        },
      },
    },
  });
  if (!license) notFound();

  const payments = license.payments.filter((p) => p.status === "CAPTURED");
  const funds = licenseFundsMinor({ ...license, payments });
  const state = contractState(
    {
      ...license,
      settledMinor: settledMinor(payments),
      dueAt: license.proformas.find((p) => !p.cancelledAt)?.dueAt ?? null,
    },
    new Date(),
  );
  const trial = license.basis === "TRIAL";
  const value = license.confirmedValueMinor ?? license.contractValueMinor;
  // No membership here means platform staff.
  const mayEditBilling = !membership || hasOrgRole(membership.role, ["ORG_OWNER"]);
  const consumed = license.redemptions.reduce((s, c) => s + c.amountMinor, 0n);

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`/org/${tenantSlug}/licenses`}
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          ← Contracts
        </Link>
        <div className="mt-1 flex items-center gap-2">
          <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
            {license.kind === "CREDIT_POOL"
              ? "Credit pool"
              : license.kind === "PROGRAM"
                ? `Program: ${license.program?.title}`
                : "Catalog seats"}
          </h1>
          <Pill tone={state.tone}>{state.label}</Pill>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {formatIstDate(license.startsAt)} →{" "}
          {formatIstDate(license.endsAt)}
          {license.contractRef ? ` · ${license.contractRef}` : ""}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {license.kind === "CREDIT_POOL" ? (
          <>
            <StatCard
              icon="earnings"
              label="Paid in"
              value={formatMoney(funds)}
              tone="primary"
            />
            <StatCard
              icon="earnings"
              label="Consumed"
              value={formatMoney(consumed)}
              tone="distinction"
            />
            <StatCard
              icon="earnings"
              label="Balance"
              value={formatMoney(poolBalanceMinor(funds, consumed))}
              tone="success"
            />
          </>
        ) : (
          <>
            <StatCard
              icon="roster"
              label="Seats"
              value={`${license.seatsAssigned.filter((s) => s.status !== "REVOKED").length} / ${license.seats}`}
              tone="info"
            />
            {license.kind === "CATALOG" && (
              <StatCard
                icon="licenses"
                label="Catalog scope"
                value={license.scopeAll ? "Full catalog" : `${license._count.scopeItems} courses`}
                tone="neutral"
              />
            )}
          </>
        )}
        {!trial && <StatCard
          icon="earnings"
          label="Contract value"
          value={value ? formatMoney(value) : "—"}
          tone="primary"
        />}
      </div>

      {license.kind === "CREDIT_POOL" && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="text-base font-extrabold">Consumption ledger</div>
          <div className="mt-4 space-y-2 text-sm">
            {license.redemptions.length === 0 ? (
              <p className="text-muted-foreground">No redemptions yet.</p>
            ) : (
              license.redemptions.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-xl border border-border px-3 py-2"
                >
                  <div>
                    <span className="font-bold">
                      {c.course?.title ?? c.project?.title}
                    </span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {shownPerson(c.user).name} ·{" "}
                      {formatIstDate(c.createdAt)}
                    </span>
                  </div>
                  <span className="font-bold">−{formatMoney(c.amountMinor)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {trial ? (
        <p className="text-sm text-muted-foreground">
          This free trial costs nothing and turns into nothing by itself. To go on after it, ask us for a
          contract.
        </p>
      ) : (
        <>
      <div className="space-y-4 rounded-2xl border border-border bg-card p-5">
        <div>
          <div className="text-base font-extrabold">Proforma invoices</div>
          <p className="mt-1 text-sm text-muted-foreground">
            Our request for payment, with the amount, the due date and our bank details. The invoice
            follows when your payment arrives.
          </p>
        </div>
        <ProformaList proformas={license.proformas} />
        {mayEditBilling && license.status !== "CANCELLED" ? (
          <PurchaseOrderForm
            tenantSlug={tenantSlug}
            licenseId={license.id}
            purchaseOrderRef={license.purchaseOrderRef}
          />
        ) : license.purchaseOrderRef ? (
          <p className="text-sm">Purchase order: {license.purchaseOrderRef}</p>
        ) : null}
        <p className="text-sm text-muted-foreground">
          The name and address on these documents are under{" "}
          <Link href={`/org/${tenantSlug}/settings`} className="text-primary hover:underline">
            Settings
          </Link>
          .
        </p>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5">
        <div className="text-base font-extrabold">Payments</div>
        <div className="mt-4 space-y-2 text-sm">
          {license.payments.length === 0 ? (
            <p className="text-muted-foreground">
              None yet. We record your payment when it reaches our account, and issue
              the invoice.
            </p>
          ) : (
            license.payments.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-xl border border-border px-3 py-2"
              >
                <span className="text-muted-foreground">
                  {p.providerPaymentRef} ·{" "}
                  {p.capturedAt && formatIstDate(p.capturedAt)}
                </span>
                <span className="flex items-center gap-4">
                  <InvoiceLinks invoices={p.invoices} />
                  <span className="font-bold">
                    {formatMoney(p.amountMinor)}
                    {p.taxDeductedMinor > 0n &&
                      ` and ${formatMoney(p.taxDeductedMinor)} tax you deducted`}
                    {p.status === "REVERSED" && " (recorded by mistake, taken back)"}
                  </span>
                </span>
              </div>
            ))
          )}
        </div>
      </div>
        </>
      )}
    </div>
  );
}
