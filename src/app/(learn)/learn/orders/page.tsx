import Link from "next/link";

import { InvoiceLinks, Pill, type PillTone } from "@/components/shared";
import { requireUser } from "@/lib/auth/session";
import {
  courseRefundInclude,
  courseRefundInWords,
  courseRefundStateOf,
  courseRefundTerms,
} from "@/lib/commerce/course-refund";
import {
  projectRefund,
  refundInWords,
  refundMinor,
  refundStateSelect,
} from "@/lib/commerce/project-refund";
import { isLeftToBuyerRefund, isStartedByStaff } from "@/lib/commerce/refund-terms";
import { unpaidOrderBlocker } from "@/lib/commerce/pay-now";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";
import { getPaymentProvider } from "@/lib/payments";

import { PayNowButton } from "./pay-now-button";
import { RequestRefundButton } from "./request-refund-button";

export const metadata = { title: "Orders & refunds" };

const ORDER_STATUS_TONE: Record<string, PillTone> = {
  PAID: "success",
  PENDING_PAYMENT: "distinction",
  PARTIALLY_REFUNDED: "neutral",
  REFUNDED: "neutral",
  FAILED: "destructive",
  CANCELLED: "destructive",
  EXPIRED: "destructive",
};

const REFUND_STATUS_TONE: Record<string, PillTone> = {
  REQUESTED: "distinction",
  APPROVED: "info",
  PROCESSING: "distinction",
  PROCESSED: "success",
  REJECTED: "destructive",
  FAILED: "destructive",
};

export default async function OrdersPage() {
  const session = await requireUser("/learn/orders");

  const orders = await db.order.findMany({
    where: { userId: session.user.id, status: { not: "DRAFT" } },
    orderBy: { createdAt: "desc" },
    include: {
      invoices: {
        orderBy: { issuedAt: "asc" },
        select: { id: true, number: true, kind: true, voidedAt: true },
      },
      payments: { select: { status: true, mode: true } },
      items: {
        include: {
          product: { select: { status: true } },
          refunds: { orderBy: { createdAt: "desc" } },
          projectRun: { select: refundStateSelect },
          ...courseRefundInclude,
        },
      },
    },
  });

  if (orders.length === 0) {
    return (
      <div className="space-y-6">
        <div className="border-border bg-card text-muted-foreground rounded-2xl border px-6 py-16 text-center text-sm">
          No orders yet — your purchases will appear here.
        </div>
      </div>
    );
  }

  const now = new Date();
  const mode = getPaymentProvider().mode();

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
        Orders & refunds
      </h1>
      {orders.map((order) => (
        <div key={order.id} className="border-border bg-card rounded-2xl border p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-base font-extrabold">Order #{order.orderNo}</span>
              <span className="text-muted-foreground ml-2 text-sm font-semibold">
                {formatIstDate(order.createdAt)}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <Pill tone={ORDER_STATUS_TONE[order.status] ?? "neutral"}>
                {order.status === "PAID" && order.totalMinor === 0n
                  ? "free"
                  : order.status.toLowerCase().replace("_", " ")}
              </Pill>
              <span className="text-sm font-extrabold tabular-nums">
                {formatMoney(order.totalMinor)}
              </span>
            </div>
          </div>
          {order.invoices.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              <InvoiceLinks invoices={order.invoices} />
            </div>
          )}
          {order.status === "PENDING_PAYMENT" || order.status === "EXPIRED" ? (
            <div className="mt-2 text-sm">
              {unpaidOrderBlocker(order, mode, now) ?? (
                <PayNowButton orderId={order.id} email={session.user.email} />
              )}
            </div>
          ) : null}
          <div className="mt-3 space-y-2">
            {order.items.map((item) => {
              const openRefund = item.refunds.find((r) =>
                ["REQUESTED", "APPROVED", "PROCESSING"].includes(r.status),
              );
              const owedRefund = item.refunds.find(
                (r) => r.status === "FAILED" && !r.failureClosedAt,
              );
              // Only while nothing came after it. One that a dispute closed was decided by nobody here.
              const closed = item.refunds[0]?.status === "REJECTED" ? item.refunds[0] : null;
              // Left to a buyer who finished the course: nobody refused it, and the terms say what they can do.
              const refused = closed && !isLeftToBuyerRefund(closed) ? closed : null;
              const byStaff = item.refunds.find(
                (r) =>
                  (r === openRefund || r === owedRefund || r === refused || r.status === "PROCESSED") &&
                  isStartedByStaff(r, order.userId),
              );
              const processedRefund = item.refunds.find((r) => r.status === "PROCESSED");
              const run = item.projectRun;
              const refund = run ? projectRefund(run, now) : null;
              const terms = run && refund ? refundInWords(refund, run, item, now) : null;
              const course =
                item.productType === "PROJECT" ? null : courseRefundTerms(courseRefundStateOf(item), now);
              const refundableNow =
                item.totalMinor > 0n &&
                order.status !== "REFUNDED" &&
                item.fulfillmentStatus === "FULFILLED" &&
                !openRefund &&
                (item.productType === "PROJECT"
                  ? !owedRefund && refund !== null && refund.share !== "NONE"
                  : course!.blocked === null);
              // Said only while it can still be acted on.
              const isOpenSale = item.fulfillmentStatus === "FULFILLED" && !openRefund;

              return (
                <div
                  key={item.id}
                  className="border-border flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-sm"
                >
                  <div className="max-w-xl">
                    <div className="font-bold">{item.title}</div>
                    <div className="text-muted-foreground text-xs">
                      {item.totalMinor === 0n
                        ? "Free: nothing to refund"
                        : item.productType === "PROJECT"
                          ? isOpenSale && !owedRefund
                            ? terms
                            : null
                          : // Not "you get back everything" above a refusal.
                            isOpenSale && !(refused && course!.why === "COHORT_CANCELLED")
                            ? courseRefundInWords(course!)
                            : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold tabular-nums">{formatMoney(item.totalMinor)}</span>
                    {processedRefund && (
                      <Pill tone="success">
                        {processedRefund.amountMinor < item.totalMinor
                          ? `${formatMoney(processedRefund.amountMinor)} refunded`
                          : "refunded"}
                      </Pill>
                    )}
                    {owedRefund && !openRefund && (
                      <span className="max-w-56 text-xs">
                        Your refund of {formatMoney(owedRefund.amountMinor)} has not gone out yet.
                        We&apos;re working on it, and you don&apos;t have to do anything.
                      </span>
                    )}
                    {openRefund && (
                      <Pill tone={REFUND_STATUS_TONE[openRefund.status] ?? "distinction"}>
                        refund of {formatMoney(openRefund.amountMinor)}{" "}
                        {openRefund.status.toLowerCase()}
                      </Pill>
                    )}
                    {refundableNow && (
                      <RequestRefundButton
                        orderItemId={item.id}
                        project={
                          refund && terms
                            ? {
                                terms,
                                amountMinor: refundMinor(refund, item.totalMinor).toString(),
                              }
                            : undefined
                        }
                        finished={course?.finished}
                      />
                    )}
                  </div>
                  {byStaff && byStaff !== refused && byStaff.note ? (
                    <p className="w-full text-xs break-words whitespace-pre-line">
                      We started this refund ourselves. The reason: {byStaff.note}
                    </p>
                  ) : null}
                  {openRefund?.status === "REQUESTED" && !openRefund.requestedById && course?.finished ? (
                    <p className="w-full text-xs">
                      You have finished the course since. We don&apos;t send this refund by itself, because it would end your
                      certificate. When our team looks at it, you are told that you can choose.
                    </p>
                  ) : null}
                  {refused && byStaff === refused ? (
                    <p className="border-border w-full border-t pt-2 text-xs break-words whitespace-pre-line">
                      We had started a refund of this and stopped it. You keep what you bought. Why:{" "}
                      {refused.refusalReason}
                    </p>
                  ) : refused ? (
                    <div className="border-border w-full space-y-1 border-t pt-2">
                      <Pill tone="destructive">{refused.decidedById ? "refund refused" : "refund request closed"}</Pill>
                      <p className="text-xs">
                        {refused.decidedAt ? `${formatIstDate(refused.decidedAt)}. ` : ""}
                        {refused.refusalReason ? (
                          <span className="break-words whitespace-pre-line">Why: {refused.refusalReason}</span>
                        ) : (
                          "We have no reason on record."
                        )}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        You don&apos;t agree? Send us a complaint on the{" "}
                        <Link href="/complaints" className="underline underline-offset-4">
                          complaints page
                        </Link>
                        . We answer it within one month.
                      </p>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
