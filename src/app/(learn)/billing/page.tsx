import Link from "next/link";

import { InvoiceLinks, Pill, type PillTone } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { getActiveSubscriptionWithPlan } from "@/lib/commerce/entitlements";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import { planDisplayName } from "@/lib/marketing/plan-highlights";
import { formatMoney } from "@/lib/money";

import { CancelSubscriptionButton } from "./cancel-subscription-button";

export const metadata = { title: "Billing" };

const SUBSCRIPTION_STATUS_TONE: Record<string, PillTone> = {
  ACTIVE: "success",
  TRIALING: "success",
  PAST_DUE: "distinction",
  PAUSED: "neutral",
  CANCELLED: "neutral",
  EXPIRED: "neutral",
  INCOMPLETE: "distinction",
};

export default async function BillingPage() {
  const session = await requireUser("/billing");
  const sub = await getActiveSubscriptionWithPlan(session.user.id);

  const payments = await db.payment.findMany({
    where: {
      status: "CAPTURED",
      OR: [{ order: { userId: session.user.id } }, { subscription: { userId: session.user.id } }],
    },
    orderBy: { capturedAt: "desc" },
    take: 20,
    include: {
      invoices: { orderBy: { issuedAt: "asc" }, select: { id: true, number: true, kind: true, voidedAt: true } },
      order: true,
      subscription: { include: { plan: { include: { product: true } } } },
    },
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Billing</h1>

      <div className="rounded-2xl border border-border bg-card p-5">
        <h2 className="text-base font-extrabold">Membership</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Memberships add breadth and mentor benefits — à la carte purchases are never gated.
        </p>
        <div className="mt-4">
          {sub ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xl font-extrabold">{planDisplayName(sub.plan.product.title)}</span>
                <Pill tone={SUBSCRIPTION_STATUS_TONE[sub.status] ?? "neutral"}>
                  {sub.status.toLowerCase().replace("_", " ")}
                </Pill>
                {sub.cancelAtPeriodEnd && (
                  <Pill tone="distinction">ends at period close</Pill>
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                {sub.interval === "MONTHLY" ? "Monthly" : "Annual"} billing
                {sub.currentPeriodEnd
                  ? ` · ${sub.cancelAtPeriodEnd ? "ends" : "renews by itself on"} ${formatIstDate(sub.currentPeriodEnd)}`
                  : ""}
              </p>
              {sub.credits.length > 0 && (
                <div className="text-sm">
                  <p className="font-bold">Project credits</p>
                  {sub.credits.slice(0, 4).map((c) => (
                    <p key={c.id} className="text-muted-foreground">
                      {c.creditType === "SPRINT_PROJECT" ? "Sprint" : "Flagship"} ·{" "}
                      {c.periodStart.toLocaleDateString("en-IN", {
                        ...(c.creditType === "SPRINT_PROJECT" ? { month: "short" } : {}),
                        year: "numeric",
                        timeZone: "Asia/Kolkata",
                      })}
                      : {c.grantedCount - c.usedCount} of {c.grantedCount} left
                    </p>
                  ))}
                </div>
              )}
              {!sub.cancelAtPeriodEnd && (
                <CancelSubscriptionButton subscriptionId={sub.id} />
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                You&apos;re on the Free tier — everything à la carte.
              </p>
              <Button render={<Link href="/pricing" />} className="rounded-full">
                See memberships
              </Button>
            </div>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5">
        <h2 className="text-base font-extrabold">Payment history</h2>
        <div className="mt-4">
          {payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No payments yet.</p>
          ) : (
            <div className="space-y-2">
              {payments.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5 text-sm"
                >
                  <div>
                    <div className="font-bold">
                      {p.order
                        ? `Order #${p.order.orderNo}`
                        : `${planDisplayName(p.subscription?.plan.product.title ?? "Membership")} renewal`}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {p.capturedAt && formatIstDate(p.capturedAt)}
                    </div>
                    <div className="flex flex-wrap gap-x-4">
                      <InvoiceLinks invoices={p.invoices} />
                    </div>
                  </div>
                  <span className="font-bold tabular-nums">{formatMoney(p.amountMinor)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
