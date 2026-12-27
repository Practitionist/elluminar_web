"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { decideRefund, nameProviderRefund, settleFailedRefund } from "@/actions/refunds";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { REFUSAL_MAX } from "@/lib/validation/refund";

import { ReasonDialog } from "../moderation/reason-dialog";

export function RefundDecisionButtons({
  refundId,
  canReject,
  byStaff,
}: {
  refundId: string;
  /** False for a payment that gave the buyer nothing: it can only be returned. */
  canReject: boolean;
  /** One of the team started it. */
  byStaff: boolean;
}) {
  const { execute, executeAsync, isPending } = useAction(decideRefund, {
    onSuccess: ({ data }) =>
      data?.status === "pending"
        ? toast.info(
            "Approved. The payment provider hasn't confirmed yet — it will complete automatically.",
          )
        : data?.status === "left-to-buyer"
          ? toast.info(
              "Not sent. The student finished the course since, and a refund would end the certificate. We told them that they can ask for it.",
              { duration: 10_000 },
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
        <ReasonDialog
          label="Refuse"
          title="Refuse this refund"
          effect={
            byStaff
              ? "The student keeps what they bought, and gets a notice with your reason."
              : "The student gets a notice and an email with your reason and how to object."
          }
          reader="The student"
          max={REFUSAL_MAX}
          disabled={isPending}
          onConfirm={async (reason) =>
            Boolean((await executeAsync({ refundId, decision: "REJECTED", reason })).data)
          }
        />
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

/** For a failed refund whose payment was refunded in the Razorpay dashboard. */
export function DashboardRefundForm({ refundId }: { refundId: string }) {
  const [providerRefundRef, setRef] = useState("");
  const { execute, isPending } = useAction(nameProviderRefund, {
    onSuccess: ({ input }) => {
      toast.success(input.as === "OWED" ? "Settled" : "Recorded. You can try again now.");
      setRef("");
    },
    onError: ({ error }) =>
      toast.error(
        error.serverError ?? (error.validationErrors ? "A refund id looks like rfnd_…" : "Failed"),
      ),
  });
  const send = (as: "OWED" | "OTHER", question: string) => {
    if (window.confirm(question)) execute({ refundId, providerRefundRef, as });
  };
  return (
    <details className="w-full">
      <summary className="cursor-pointer text-xs font-semibold">
        Refunded in the Razorpay dashboard?
      </summary>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Input
          aria-label="Razorpay refund id"
          placeholder="rfnd_…"
          value={providerRefundRef}
          onChange={(e) => setRef(e.target.value)}
          className="w-56"
        />
        <Button
          size="sm"
          disabled={isPending || !providerRefundRef}
          onClick={() =>
            send("OWED", "Did this Razorpay refund pay back exactly what is owed here? The refund is then finished.")
          }
        >
          Already paid back
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={isPending || !providerRefundRef}
          onClick={() =>
            send("OTHER", "Was this Razorpay refund for something else? This can't be undone, and what is owed here can then be sent as well. The books are not changed for it.")
          }
        >
          It was for something else
        </Button>
      </div>
    </details>
  );
}
