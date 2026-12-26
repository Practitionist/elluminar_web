import { Pill, type PillTone } from "@/components/shared";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { DisputeStatus } from "@/generated/prisma/enums";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { HOLDING_DISPUTE_WHERE } from "@/lib/commerce/dispute-hold";
import { disputeStaffText } from "@/lib/commerce/disputes";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { formatMoney } from "@/lib/money";

export const metadata = { title: "Disputes" };

const STATUS: Record<DisputeStatus, { label: string; tone: PillTone }> = {
  OPEN: { label: "needs a reply", tone: "destructive" },
  UNDER_REVIEW: { label: "with the bank", tone: "info" },
  WON: { label: "won", tone: "success" },
  LOST: { label: "lost", tone: "destructive" },
  CLOSED: { label: "closed", tone: "neutral" },
};

const HEADINGS = ["Dispute", "Paid for", "Amount", "Status", "What happens now"];

export default async function AdminDisputesPage() {
  await requirePlatformAdmin();
  const include = {
    payment: {
      select: {
        order: { select: { orderNo: true } },
        subscription: { select: { plan: { select: { name: true } } } },
      },
    },
  } as const;
  const [holding, finished] = await Promise.all([
    db.paymentDispute.findMany({
      where: HOLDING_DISPUTE_WHERE,
      orderBy: { respondBy: { sort: "asc", nulls: "first" } },
      include,
    }),
    db.paymentDispute.findMany({
      where: { NOT: HOLDING_DISPUTE_WHERE },
      orderBy: { decidedAt: "desc" },
      take: 50,
      include,
    }),
  ]);

  const nextStep = (d: (typeof holding)[number]) => {
    if (d.staffReason) return disputeStaffText(d.staffReason);
    switch (d.status) {
      case "OPEN":
        return d.respondBy
          ? `Reply in the Razorpay dashboard by ${formatIstDateTime(d.respondBy)}.`
          : "Reply in the Razorpay dashboard. It gave no date here.";
      case "UNDER_REVIEW":
        return "Wait for the bank.";
      case "LOST":
        return d.settledAt
          ? `Sale reversed on ${formatIstDate(d.settledAt)}.`
          : "Waiting for a refund that was already on its way.";
      default:
        return "Nothing. The hold is off.";
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Disputes</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Payments a customer&apos;s bank has challenged. Until one is settled, its payment
          can&apos;t be refunded and the seller&apos;s share can&apos;t be paid out. Send evidence
          in the Razorpay dashboard.
        </p>
      </div>
      <div className="border-border overflow-x-auto rounded-2xl border">
        <Table>
          <TableHeader>
            <TableRow>
              {HEADINGS.map((heading) => (
                <TableHead
                  key={heading}
                  className="text-muted-foreground text-xs font-bold uppercase"
                >
                  {heading}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {holding.length + finished.length === 0 ? (
              <TableRow>
                <TableCell colSpan={HEADINGS.length} className="text-muted-foreground text-center">
                  No disputes.
                </TableCell>
              </TableRow>
            ) : (
              [...holding, ...finished].map((d) => (
                <TableRow key={d.id} className="border-border border-t">
                  <TableCell>
                    <div className="font-medium">{d.providerDisputeRef}</div>
                    <div className="text-muted-foreground text-xs">
                      {d.providerPaymentRef}
                      {d.mode === "TEST" ? " · test" : ""}
                    </div>
                  </TableCell>
                  <TableCell>
                    {d.payment?.order
                      ? `Order #${d.payment.order.orderNo}`
                      : (d.payment?.subscription?.plan.name ?? "—")}
                  </TableCell>
                  <TableCell>
                    <div className="font-medium">{formatMoney(d.amountMinor, d.currency)}</div>
                    {d.reason && <div className="text-muted-foreground text-xs">{d.reason}</div>}
                  </TableCell>
                  <TableCell>
                    <Pill tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Pill>
                  </TableCell>
                  <TableCell className="max-w-xs text-sm whitespace-normal">
                    {nextStep(d)}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
