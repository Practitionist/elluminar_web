import { Pill } from "@/components/shared";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { RefundReason } from "@/generated/prisma/enums";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { isStartedByStaff } from "@/lib/commerce/refund-terms";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import { OWED_REFUND_WHERE } from "@/lib/learning/project-runs";
import { formatMoney } from "@/lib/money";
import { KICKOFF_OUTCOMES } from "@/lib/validation/mentor";

import {
  DashboardRefundForm,
  FailedRefundButtons,
  RefundDecisionButtons,
} from "./refund-decision-buttons";

export const metadata = { title: "Refund requests" };

/** Why a project's refund is this much, as `projectRefund` found when the student asked. */
const PROJECT_REASON: Partial<Record<RefundReason, string>> = {
  PRE_KICKOFF: "Everything: the project had not started",
  MENTOR_MISSED_KICKOFF: "Everything: the mentor missed the kickoff and none was held since",
  STARTED_NOT_REVIEWED: "Half: the project had started, and the mentor had given no review",
  OTHER: "Everything: no mentor for 7 days or more",
};

export default async function AdminRefundsPage() {
  await requirePlatformAdmin();
  const refunds = await db.refund.findMany({
    where: { status: "REQUESTED" },
    orderBy: { createdAt: "asc" },
    include: {
      orderItem: {
        select: {
          title: true,
          productType: true,
          totalMinor: true,
          projectRun: { select: { mentorKickoffAt: true, kickoffOutcome: true } },
        },
      },
      payment: { select: { order: { select: { orderNo: true, userId: true, user: true } } } },
      requestedBy: { select: { name: true } },
    },
  });

  const failed = await db.refund.findMany({
    where: OWED_REFUND_WHERE,
    orderBy: { createdAt: "asc" },
    include: {
      orderItem: { select: { title: true, fulfillmentStatus: true } },
      payment: {
        select: { providerPaymentRef: true, order: { select: { orderNo: true, user: true } } },
      },
    },
  });

  return (
    <div className="space-y-6">
      {failed.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-base font-extrabold">Did not go out</h2>
          <p className="text-sm text-muted-foreground">
            Approved, and still owed. A project waits until its refund is sent or closed. Trying again
            sends the same amount.
          </p>
          {failed.map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm"
            >
              <div className="max-w-2xl">
                <div className="font-medium">
                  {formatMoney(r.amountMinor, r.currency)} ·{" "}
                  {r.orderItem?.title ?? "Whole payment (nothing was given for it)"}
                </div>
                <div className="text-xs text-muted-foreground">
                  Order #{r.payment.order?.orderNo} · {r.payment.order?.user.name} ·{" "}
                  {r.payment.order?.user.email} · asked {formatIstDate(r.createdAt)} ·{" "}
                  {r.payment.providerPaymentRef}
                </div>
                {r.failureReason ? <p className="mt-1 text-xs">{r.failureReason}</p> : null}
              </div>
              <FailedRefundButtons
                refundId={r.id}
                canClose={r.orderItem?.fulfillmentStatus === "FULFILLED"}
              />
              {r.payment.providerPaymentRef ? <DashboardRefundForm refundId={r.id} /> : null}
            </div>
          ))}
        </section>
      ) : null}
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
        Refund requests
      </h1>
      {refunds.length === 0 ? (
        <p className="text-sm text-muted-foreground">No pending refund requests.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                  Item
                </TableHead>
                <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                  Buyer
                </TableHead>
                <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                  Reason
                </TableHead>
                <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                  Amount
                </TableHead>
                <TableHead className="text-right text-xs font-bold uppercase text-muted-foreground">
                  Decision
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {refunds.map((r) => {
                const byStaff = isStartedByStaff(r, r.payment.order?.userId ?? "");
                return (
                <TableRow key={r.id} className="border-t border-border">
                  <TableCell className="min-w-60 align-top break-words whitespace-normal">
                    <div className="font-medium">
                      {r.orderItem?.title ?? "Whole payment (nothing was given for it)"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Order #{r.payment.order?.orderNo} ·{" "}
                      {formatIstDate(r.createdAt)}
                    </div>
                    {byStaff ? (
                      <p className="mt-1 text-xs">Started by {r.requestedBy?.name}. What the student reads:</p>
                    ) : null}
                    {r.note && <p className="mt-1 text-xs text-muted-foreground">“{r.note}”</p>}
                  </TableCell>
                  <TableCell className="max-w-56 align-top break-words whitespace-normal">
                    <div>{r.payment.order?.user.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.payment.order?.user.email}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-56 align-top break-words whitespace-normal">
                    <Pill tone="neutral">
                      {byStaff ? "started by our team" : r.reason.toLowerCase().replace(/_/g, " ")}
                    </Pill>
                    {!byStaff && r.orderItem?.productType === "PROJECT" ? (
                      <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                        {PROJECT_REASON[r.reason]}.{" "}
                        {r.orderItem.projectRun?.kickoffOutcome
                          ? `On record: ${KICKOFF_OUTCOMES[r.orderItem.projectRun.kickoffOutcome].toLowerCase()}.`
                          : "No report on the kickoff."}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="font-medium">
                    {formatMoney(r.amountMinor)}
                    {r.orderItem && r.amountMinor < r.orderItem.totalMinor ? (
                      <div className="text-xs font-normal text-muted-foreground">
                        of {formatMoney(r.orderItem.totalMinor)} paid
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right">
                    <RefundDecisionButtons refundId={r.id} canReject={r.orderItem !== null} byStaff={byStaff} />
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
