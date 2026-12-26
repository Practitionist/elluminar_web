"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { decideRefund, settleFailedRefund } from "@/actions/refunds";
import { Button } from "@/components/ui/button";

export function RefundDecisionButtons({
  refundId,
  canReject,
}: {
  refundId: string;
  /** False for a payment that gave the buyer nothing: it can only be returned. */
  canReject: boolean;
}) {
  const { execute, isPending } = useAction(decideRefund, {
    onSuccess: ({ data }) =>
      data?.status === "pending"
        ? toast.info(
            "Approved. The payment provider hasn't confirmed yet — it will complete automatically.",
          )
        : toast.success("Decision recorded"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <div className="flex justify-end gap-2">
      <Button
        size="sm"
        disabled={isPending}
        onClick={() => execute({ refundId, decision: "APPROVED" })}
      >
        {isPending ? "Processing…" : "Approve & process"}
      </Button>
      {canReject ? (
        <Button
          size="sm"
          variant="outline"
          disabled={isPending}
          onClick={() => execute({ refundId, decision: "REJECTED" })}
        >
          Reject
        </Button>
      ) : null}
    </div>
  );
}

/** For a refund that failed and is still owed. */
export function FailedRefundButtons({
  refundId,
  canClose,
}: {
  refundId: string;
  /** False when the buyer has nothing for the money: it can only be sent. */
  canClose: boolean;
}) {
  const { execute, isPending } = useAction(settleFailedRefund, {
    onSuccess: ({ data }) =>
      data?.status === "pending"
        ? toast.info("Sent. The payment provider hasn't confirmed yet. It will complete by itself.")
        : toast.success(data?.status === "closed" ? "Closed" : "Refunded"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <div className="flex justify-end gap-2">
      <Button size="sm" disabled={isPending} onClick={() => execute({ refundId, step: "RETRY" })}>
        {isPending ? "Working…" : "Try again"}
      </Button>
      {canClose ? (
        <Button
          size="sm"
          variant="outline"
          disabled={isPending}
          onClick={() => {
            if (
              window.confirm(
                "Close without a refund? Only if the student agreed to keep what they bought. Don't close one that you paid another way: the books would be wrong.",
              )
            ) {
              execute({ refundId, step: "CLOSE" });
            }
          }}
        >
          Close
        </Button>
      ) : null}
    </div>
  );
}
