import Link from "next/link";

import { Pill } from "@/components/shared";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { APPROVED_BUYER } from "@/lib/auth/tenant-access";
import { LISTED_WHERE } from "@/lib/catalog-visibility";
import { contractDescription } from "@/lib/commerce/billing-details";
import { getPlatformSettings } from "@/lib/commerce/pricing";
import { db } from "@/lib/db";
import { contractItemWhere } from "@/lib/enterprise/contract-items";
import { contractState } from "@/lib/enterprise/contract-state";
import { settledMinor } from "@/lib/enterprise/credit-math";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";

import { CreateTrialDialog } from "./create-trial-dialog";

export const metadata = { title: "Contracts" };

export default async function AdminLicensesPage() {
  await requirePlatformAdmin();
  const [licenses, organizations, courses, settings] = await Promise.all([
    db.license.findMany({
      orderBy: { endsAt: "asc" },
      include: {
        organization: { select: { displayName: true, slug: true, type: true } },
        program: { select: { title: true } },
        payments: {
          where: { status: "CAPTURED" },
          select: { amountMinor: true, taxDeductedMinor: true },
        },
        proformas: { where: { cancelledAt: null }, select: { dueAt: true } },
      },
    }),
    db.organization.findMany({
      where: APPROVED_BUYER,
      orderBy: { displayName: "asc" },
      select: { id: true, displayName: true, programs: { select: { id: true, title: true } } },
    }),
    db.product.findMany({
      where: { type: "COURSE", ...LISTED_WHERE, AND: [contractItemWhere(null)] },
      select: { id: true, title: true },
      orderBy: { title: "asc" },
      take: 200,
    }),
    getPlatformSettings(),
  ]);

  const now = new Date();
  const soon = new Date(now.getTime() + 60 * 86400_000);

  const contracts = licenses.filter((l) => l.basis === "PAID");
  const trials = licenses.filter((l) => l.basis === "TRIAL");
  const table = (rows: typeof licenses, empty: string) => (
    <div className="border-border overflow-x-auto rounded-2xl border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="text-muted-foreground text-xs font-bold uppercase">
              Organisation
            </TableHead>
            <TableHead className="text-muted-foreground text-xs font-bold uppercase">
              Kind
            </TableHead>
            <TableHead className="text-muted-foreground text-xs font-bold uppercase">
              Window
            </TableHead>
            <TableHead className="text-muted-foreground text-xs font-bold uppercase">
              Value / paid
            </TableHead>
            <TableHead className="text-muted-foreground text-xs font-bold uppercase">
              Status
            </TableHead>
            <TableHead className="text-muted-foreground text-right text-xs font-bold uppercase">
              Contract
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={6} className="text-muted-foreground text-center">
                {empty}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((l) => {
              const paid = settledMinor(l.payments);
              const state = contractState(
                { ...l, settledMinor: paid, dueAt: l.proformas[0]?.dueAt ?? null },
                now,
              );
              const renewalDue = l.basis === "PAID" && l.status === "ACTIVE" && l.endsAt < soon;
              return (
                <TableRow key={l.id} className="border-border border-t">
                  <TableCell>
                    <div className="font-medium">{l.organization.displayName}</div>
                    <div className="text-muted-foreground text-xs">
                      {l.organization.type.toLowerCase()} · /org/{l.organization.slug}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Pill tone="neutral">{l.kind.toLowerCase().replace("_", " ")}</Pill>
                    {l.program && (
                      <div className="text-muted-foreground text-xs">{l.program.title}</div>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-sm">
                    {formatIstDate(l.startsAt)} → {formatIstDate(l.endsAt)}
                    {renewalDue && (
                      <Pill tone="destructive" className="ml-2">
                        renewal due
                      </Pill>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">
                    {l.basis === "TRIAL" ? (
                      <>free, {l.seats} seats</>
                    ) : l.confirmedValueMinor != null ? (
                      formatMoney(l.confirmedValueMinor)
                    ) : (
                      <span className="text-muted-foreground">
                        {l.contractValueMinor
                          ? `${formatMoney(l.contractValueMinor)} proposed`
                          : "not confirmed"}
                      </span>
                    )}
                    {l.kind === "CREDIT_POOL" && l.creditAllowanceMinor > 0n && (
                      <div className="text-muted-foreground text-xs">
                        + {formatMoney(l.creditAllowanceMinor)} allowance
                      </div>
                    )}
                    {paid > 0n && (
                      <div className="text-muted-foreground text-xs">paid {formatMoney(paid)}</div>
                    )}
                  </TableCell>
                  <TableCell>
                    <Pill tone={state.tone}>{state.label}</Pill>
                    {[l.activationOverrideReason, l.notes].map((text, i) =>
                      text ? (
                        <p
                          key={i}
                          className="text-muted-foreground mt-1 max-w-xs text-xs whitespace-pre-line"
                        >
                          {text}
                        </p>
                      ) : null,
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Link
                      href={`/admin/licenses/${l.id}`}
                      className="text-primary text-sm font-semibold hover:underline"
                    >
                      Open
                    </Link>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Contracts</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Open a contract to agree its value, issue a proforma and record its payments. Students can
          start once it is paid, or earlier if you say so. Contracts ending within 60 days are
          flagged for renewal.
        </p>
      </div>
      {table(contracts, "No contracts yet.")}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-display text-xl font-medium tracking-tight">Free trials</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Nothing is billed for them and they count in no figure of contracts.
          </p>
        </div>
        <CreateTrialDialog
          organizations={organizations.map((o) => ({
            ...o,
            earlierTrials: trials
              .filter((t) => t.organizationId === o.id)
              .map((t) => `${contractDescription(t)} (${t.status.toLowerCase()})`),
          }))}
          courses={courses}
          maxStudents={settings.trialMaxStudents}
          maxDays={settings.trialMaxDays}
        />
      </div>
      {table(trials, "No free trials yet.")}
    </div>
  );
}
