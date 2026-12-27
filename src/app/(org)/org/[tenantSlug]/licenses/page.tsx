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
import { requireOrgTenant } from "@/lib/auth/session";
import { LISTED_WHERE } from "@/lib/catalog-visibility";
import { contractItemWhere } from "@/lib/enterprise/contract-items";
import { db } from "@/lib/db";
import { contractState } from "@/lib/enterprise/contract-state";
import { licenseFundsMinor, poolBalanceMinor, settledMinor } from "@/lib/enterprise/credit-math";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";

import { CreateLicenseDialog } from "./create-license-dialog";

export const metadata = { title: "Contracts" };

export default async function OrgLicensesPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { tenant } = await requireOrgTenant(tenantSlug, "portal.view");

  const [licenses, programs, courses] = await Promise.all([
    db.license.findMany({
      where: { organizationId: tenant.id },
      orderBy: { createdAt: "desc" },
      include: {
        program: { select: { title: true } },
        seatsAssigned: { where: { status: { in: ["INVITED", "ACTIVATED"] } } },
        redemptions: { select: { amountMinor: true } },
        payments: { where: { status: "CAPTURED" }, select: { amountMinor: true, taxDeductedMinor: true } },
        proformas: { where: { cancelledAt: null }, select: { dueAt: true } },
      },
    }),
    db.program.findMany({
      where: { organizationId: tenant.id },
      select: { id: true, title: true },
    }),
    db.product.findMany({
      where: { type: "COURSE", ...LISTED_WHERE, AND: [contractItemWhere(tenant.id)] },
      select: { id: true, title: true },
      orderBy: { course: { enrollments: { _count: "desc" } } },
      take: 200,
    }),
  ]);

  const now = new Date();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Contracts
        </h1>
        <CreateLicenseDialog
          tenantSlug={tenantSlug}
          programs={programs}
          courses={courses}
        />
      </div>
      {licenses.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card px-6 py-8 text-center text-sm text-muted-foreground">
          No contracts yet. Create one. We confirm its value and send you a proforma invoice; it
          activates when your payment arrives.
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-card p-5">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Kind</TableHead>
                <TableHead>Window</TableHead>
                <TableHead>Capacity / balance</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {licenses.map((l) => {
                const state = contractState(
                  {
                    ...l,
                    settledMinor: settledMinor(l.payments),
                    dueAt: l.proformas[0]?.dueAt ?? null,
                  },
                  now,
                );
                const consumed = l.redemptions.reduce((s, c) => s + c.amountMinor, 0n);
                return (
                  <TableRow key={l.id}>
                    <TableCell>
                      <Link
                        href={`/org/${tenantSlug}/licenses/${l.id}`}
                        className="font-semibold hover:underline"
                      >
                        {l.kind === "CREDIT_POOL"
                          ? "Credit pool"
                          : l.kind === "PROGRAM"
                            ? `Program: ${l.program?.title ?? "—"}`
                            : "Catalog seats"}
                      </Link>
                      {l.contractRef && (
                        <div className="text-xs text-muted-foreground">{l.contractRef}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {formatIstDate(l.startsAt)} →{" "}
                      {formatIstDate(l.endsAt)}
                    </TableCell>
                    <TableCell className="text-sm">
                      {l.kind === "CREDIT_POOL"
                        ? `${formatMoney(poolBalanceMinor(licenseFundsMinor(l), consumed))} left of ${formatMoney(licenseFundsMinor(l))} paid`
                        : `${l.seatsAssigned.length} / ${l.seats} seats`}
                    </TableCell>
                    <TableCell>
                      <Pill tone={state.tone}>{state.label}</Pill>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
