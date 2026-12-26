"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { decideRefund } from "@/actions/refunds";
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
