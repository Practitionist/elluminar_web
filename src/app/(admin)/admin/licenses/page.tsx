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
import { db } from "@/lib/db";
import { contractState } from "@/lib/enterprise/contract-state";
import { settledMinor } from "@/lib/enterprise/credit-math";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";

export const metadata = { title: "Contracts" };

export default async function AdminLicensesPage() {
  await requirePlatformAdmin();
  const licenses = await db.orgLicense.findMany({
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
  });

  const now = new Date();
  const soon = new Date(now.getTime() + 60 * 86400_000);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Contracts
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Open a contract to agree its value, issue a proforma and record its
          payments. Students can start once it is paid, or earlier if you say so.
          Contracts ending within 60 days are flagged for renewal.
        </p>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Organisation
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Kind
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Window
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Value / paid
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Status
              </TableHead>
              <TableHead className="text-right text-xs font-bold uppercase text-muted-foreground">
                Contract
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {licenses.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground">
                  No contracts yet.
                </TableCell>
              </TableRow>
            ) : (
              licenses.map((l) => {
                const paid = settledMinor(l.payments);
                const state = contractState(
                  { ...l, settledMinor: paid, dueAt: l.proformas[0]?.dueAt ?? null },
                  now,
                );
                const renewalDue = l.status === "ACTIVE" && l.endsAt < soon;
                return (
                  <TableRow key={l.id} className="border-t border-border">
                    <TableCell>
                      <div className="font-medium">{l.organization.displayName}</div>
                      <div className="text-xs text-muted-foreground">
                        {l.organization.type.toLowerCase()} · /org/{l.organization.slug}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Pill tone="neutral">{l.kind.toLowerCase().replace("_", " ")}</Pill>
                      {l.program && (
                        <div className="text-xs text-muted-foreground">{l.program.title}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {formatIstDate(l.startsAt)} →{" "}
                      {formatIstDate(l.endsAt)}
                      {renewalDue && (
                        <Pill tone="destructive" className="ml-2">
                          renewal due
                        </Pill>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">
                      {l.confirmedValueMinor != null ? (
                        formatMoney(l.confirmedValueMinor)
                      ) : (
                        <span className="text-muted-foreground">
                          {l.contractValueMinor
                            ? `${formatMoney(l.contractValueMinor)} proposed`
                            : "not confirmed"}
                        </span>
                      )}
                      {l.kind === "CREDIT_POOL" && l.creditAllowanceMinor > 0n && (
                        <div className="text-xs text-muted-foreground">
                          + {formatMoney(l.creditAllowanceMinor)} allowance
                        </div>
                      )}
                      {paid > 0n && (
                        <div className="text-xs text-muted-foreground">
                          paid {formatMoney(paid)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <Pill tone={state.tone}>{state.label}</Pill>
                      {[l.activationOverrideReason, l.notes].map((text, i) =>
                        text ? (
                          <p
                            key={i}
                            className="mt-1 max-w-xs text-xs whitespace-pre-line text-muted-foreground"
                          >
                            {text}
                          </p>
                        ) : null,
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Link
                        href={`/admin/licenses/${l.id}`}
                        className="text-sm font-semibold text-primary hover:underline"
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
    </div>
  );
}
