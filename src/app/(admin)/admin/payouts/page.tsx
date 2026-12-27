import { PayoutLines, PayoutList, Pill } from "@/components/shared";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requirePlatformAdmin } from "@/lib/auth/session";
import {
  hasSaleInDoubt,
  payoutPosition,
  SELLER_PAYOUT_WAIT_DAYS,
  unpaidEntries,
} from "@/lib/commerce/payout-eligibility";
import { payoutWithLines } from "@/lib/commerce/payout-lines";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";

import { PreparedPayoutActions, PreparePayoutButton } from "./payout-actions";

export const metadata = { title: "Payouts" };

const PAYEE = {
  organization: { select: { displayName: true } },
  mentorProfile: { select: { user: { select: { name: true } } } },
} as const;

export default async function AdminPayoutsPage() {
  await requirePlatformAdmin();
  const [earningsAccounts, prepared, recent] = await Promise.all([
    db.ledgerAccount.findMany({
      where: { kind: "EARNINGS_PAYABLE", ownerKind: { in: ["ORGANIZATION", "MENTOR"] } },
      include: PAYEE,
    }),
    db.payout.findMany({
      where: { status: "DRAFT" },
      orderBy: { createdAt: "asc" },
      include: payoutWithLines,
    }),
    db.payout.findMany({
      where: { status: { not: "DRAFT" } },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: payoutWithLines,
    }),
  ]);

  const entries = await unpaidEntries(
    db,
    earningsAccounts.map((a) => a.id),
    new Date(),
  );
  const accounts = earningsAccounts
    .map((a) => ({ ...a, ...payoutPosition(entries.get(a.id)!) }))
    .filter((a) => a.balanceMinor !== 0n)
    .sort((a, b) => (b.balanceMinor > a.balanceMinor ? 1 : b.balanceMinor < a.balanceMinor ? -1 : 0));

  const ownerName = (accountId: string) => {
    const account = earningsAccounts.find((a) => a.id === accountId);
    return account?.organization?.displayName ?? account?.mentorProfile?.user.name ?? "—";
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Payouts
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Balances owed to studios and mentors, paid by hand. A sale can be paid out once it is{" "}
          {SELLER_PAYOUT_WAIT_DAYS} days old, unless it is disputed or being refunded. A seat in a
          cohort also waits until the cohort has started and its buyer can&apos;t ask for a refund any more, and in a
          cancelled cohort until its refund is settled. Whoever had finished the course keeps it, so their seat can be
          paid out 45 days after the cancelling; if they ask for the money later, the next payout takes it back. Mentor fees have no wait. What was given back is taken from the next payout.
        </p>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Owner
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Type
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Balance
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Can be paid now
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Waiting
              </TableHead>
              <TableHead className="text-right text-xs font-bold uppercase text-muted-foreground">
                Action
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground">
                  No outstanding balances.
                </TableCell>
              </TableRow>
            ) : (
              accounts.map((a) => (
                <TableRow key={a.id} className="border-t border-border">
                  <TableCell className="font-medium">{ownerName(a.id)}</TableCell>
                  <TableCell>
                    <Pill tone="neutral">{a.ownerKind.toLowerCase()}</Pill>
                  </TableCell>
                  <TableCell className="font-medium">
                    {formatMoney(a.balanceMinor, a.currency)}
                  </TableCell>
                  <TableCell className="font-medium">
                    {formatMoney(a.eligibleMinor, a.currency)}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {formatMoney(a.waitingMinor, a.currency)}
                  </TableCell>
                  <TableCell className="text-right">
                    {prepared.some((p) => p.accountId === a.id) ? (
                      <span className="text-xs text-muted-foreground">Prepared, see below</span>
                    ) : a.eligibleMinor > 0n ? (
                      <PreparePayoutButton ledgerAccountId={a.id} />
                    ) : (
                      <span className="text-xs text-muted-foreground">Nothing to pay</span>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {prepared.length > 0 ? (
        <section>
          <h2 className="mb-3 text-base font-extrabold">Prepared, to be paid at the bank</h2>
          <div className="space-y-4">
            {prepared.map((p) => (
              <div key={p.id} className="space-y-4 rounded-2xl border border-border bg-card p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-bold">{ownerName(p.accountId)}</h3>
                  <span className="text-lg font-extrabold">
                    {formatMoney(p.amountMinor, p.currency)}
                  </span>
                </div>
                {hasSaleInDoubt(entries.get(p.accountId) ?? [], p.id) ? (
                  <p role="alert" className="text-sm font-semibold text-destructive">
                    A sale in this payout is disputed, is being refunded or was given back, or is a seat in a cohort that waits
                    again. If you
                    have not sent the money yet, cancel this payout and prepare it again. If you
                    have, enter its reference. The next payout takes back what really goes back to the buyer or their bank, and
                    nothing else.
                  </p>
                ) : null}
                <PayoutLines payout={p} />
                <PreparedPayoutActions payoutId={p.id} />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section>
        <h2 className="mb-3 text-base font-extrabold">Recent payouts</h2>
        <PayoutList payouts={recent} name={(p) => ownerName(p.accountId)} />
      </section>
    </div>
  );
}
