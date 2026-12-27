import { StatCard } from "@/components/dashboard/stat-card";
import { PayoutList, Pill } from "@/components/shared";
import { requireStudioTenant } from "@/lib/auth/session";
import { sellerCommissionBps } from "@/lib/commerce/commission";
import { soldItems } from "@/lib/commerce/dispute-hold";
import { payoutPositions, SELLER_PAYOUT_WAIT_DAYS } from "@/lib/commerce/payout-eligibility";
import { entryInWords, entryWordsSelect, payeePayouts } from "@/lib/commerce/payout-lines";
import { getPlatformSettings } from "@/lib/commerce/pricing";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";

export const metadata = { title: "Earnings" };

export default async function EarningsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { tenant } = await requireStudioTenant(tenantSlug, "earnings.view");

  const account = await db.ledgerAccount.findUnique({
    where: {
      organizationId_kind_currency: {
        organizationId: tenant.id,
        kind: "EARNINGS_PAYABLE",
        currency: "INR",
      },
      ownerKind: "ORGANIZATION",
    },
    include: {
      entries: {
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { transaction: { select: entryWordsSelect } },
      },
      payouts: payeePayouts,
    },
  });
  const position = account
    ? (await payoutPositions(db, [account.id], new Date())).get(account.id)
    : undefined;
  const commissionBps = sellerCommissionBps(tenant) ?? (await getPlatformSettings()).defaultCommissionBps;

  const totals = await db.orderItem.aggregate({
    // A free enrolment is not a sale.
    where: {
      sellerOrganizationId: tenant.id,
      fulfillmentStatus: "FULFILLED",
      totalMinor: { gt: 0n },
    },
    _sum: { totalMinor: true, sellerEarningsMinor: true },
    _count: { _all: true },
  });
  // A half refunded project is still sold by the half that was kept.
  const halves = await soldItems(db, {
    sellerOrganizationId: tenant.id,
    fulfillmentStatus: "REFUNDED",
  });
  const grossMinor = halves.reduce((sum, h) => sum + h.sale.totalMinor, totals._sum.totalMinor ?? 0n);
  const netMinor = halves.reduce(
    (sum, h) => sum + (h.sale.sellerEarningsMinor ?? 0n),
    totals._sum.sellerEarningsMinor ?? 0n,
  );

  return (
    <div className="space-y-8">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
        Earnings
      </h1>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          icon="earnings"
          label="Ready to pay out"
          value={formatMoney(position?.eligibleMinor ?? 0n)}
          tone="primary"
        />
        <StatCard
          icon="billing"
          label="Gross sales"
          value={formatMoney(grossMinor)}
          tone="info"
        />
        <StatCard
          icon="payouts"
          label="Net earnings"
          value={formatMoney(netMinor)}
          tone="success"
        />
        <StatCard icon="orders" label="Items sold" value={totals._count._all + halves.length} tone="distinction" />
      </div>

      {account && account.payouts.length > 0 ? (
        <section>
          <h2 className="text-base font-extrabold">Payouts</h2>
          <p className="mt-1 mb-4 text-xs font-semibold text-muted-foreground">
            Open one to see every sale and refund in it.
          </p>
          <PayoutList payouts={account.payouts} />
        </section>
      ) : null}

      <div>
        <div className="text-base font-extrabold">Ledger</div>
        {tenant.isPlatform ? (
          <p className="mt-1 text-xs font-semibold text-foreground">
            These are the platform&apos;s own sales. They count as platform revenue, so there is
            nothing to pay out here.
          </p>
        ) : null}
        <p className="mt-1 text-xs font-semibold text-muted-foreground">
          Commission: {(commissionBps / 100).toFixed(0)}%. Balance {formatMoney(position?.balanceMinor ?? 0n)}, of which{" "}
          {formatMoney(position?.waitingMinor ?? 0n)} is waiting: a sale can be paid out once it is{" "}
          {SELLER_PAYOUT_WAIT_DAYS} days old, unless the buyer&apos;s bank disputes it or it is being
          refunded. A seat in a cohort also waits until the cohort has started and its buyer can&apos;t ask for a refund
          any more. A refund or a lost dispute is taken from your next payout.
        </p>
        <div className="mt-4 space-y-2">
          {!account || account.entries.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
              No entries yet — they appear on your first sale.
            </div>
          ) : (
            account.entries.map((e) => {
              const credit = e.direction === "CREDIT";
              const words = entryInWords(e.transaction);
              return (
              <div
                key={e.id}
                className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3 text-sm"
              >
                <div className="flex items-center gap-2">
                  <Pill tone="neutral">{words.label}</Pill>
                  <span className="text-muted-foreground">{words.detail}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span
                    className={
                      credit
                        ? "font-bold text-success-subtle-foreground"
                        : "font-bold text-destructive"
                    }
                  >
                    {credit ? "+" : "−"}
                    {formatMoney(e.amountMinor)}
                  </span>
                  <span className="text-xs font-semibold text-muted-foreground">
                    {formatIstDate(e.createdAt)}
                  </span>
                </div>
              </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
