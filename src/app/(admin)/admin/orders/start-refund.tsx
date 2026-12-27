"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { startRefund } from "@/actions/refunds";
import { REFUSAL_MAX } from "@/lib/validation/refund";

import { ReasonDialog } from "../moderation/reason-dialog";

/** Staff start the refund of one item of somebody's order. It then waits on the Refunds page. */
export function StartRefund({ orderItemId, title, isProject }: { orderItemId: string; title: string; isProject: boolean }) {
  const { executeAsync, isPending } = useAction(startRefund, {
    onSuccess: () => toast.success("Started. It waits on the Refunds page."),
    onError: ({ error }) => toast.error(error.serverError ?? "That did not work."),
  });
  return (
    <ReasonDialog
      label="Start a refund"
      about={`Start a refund of ${title}`}
      title={`Refund “${title}”`}
      effect={`Everything that was paid for it goes back, whatever the refund rules say, once somebody approves it on the Refunds page. The student then gets a notice and an email with your reason. ${
        isProject
          ? "Work on the project stops now, and the project ends with the refund. One that has its result keeps it, with the certificate."
          : "Their access ends with it, and so does a certificate they earned through this purchase."
      }`}
      reader="The student"
      max={REFUSAL_MAX}
      disabled={isPending}
      onConfirm={async (reason) => Boolean((await executeAsync({ orderItemId, reason })).data)}
    />
  );
}
