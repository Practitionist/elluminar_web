"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { requestRefund } from "@/actions/refunds";
import { Button } from "@/components/ui/button";

export function RequestRefundButton({
  orderItemId,
  project,
  finished,
}: {
  orderItemId: string;
  /** For a project: what they get back today and until when, and the amount in paise. */
  project?: { terms: string; amountMinor: string };
  /** For the seat of somebody who completed the course of a cancelled cohort. */
  finished?: { certificateEnds: boolean };
}) {
  const { execute, isPending } = useAction(requestRefund, {
    onSuccess: () => toast.success("Refund requested — we'll process it shortly."),
    onError: ({ error }) => toast.error(error.serverError ?? "Request failed"),
  });

  return (
    <Button
      variant="outline"
      size="sm"
      className="rounded-full"
      disabled={isPending}
      onClick={() => {
        const question = project
          ? `${project.terms}\n\nWork stops while we decide, and the project ends once you are refunded. Request the refund?`
          : finished?.certificateEnds
            ? "Request a refund for this item? Once it is sent, your access and your certificate end, and the public page of the certificate says that the purchase was refunded. This can't be undone."
            : "Request a refund for this item? Access will be revoked once processed.";
        if (window.confirm(question)) {
          execute({ orderItemId, expectedMinor: project?.amountMinor });
        }
      }}
    >
      {isPending ? "Requesting…" : "Request refund"}
    </Button>
  );
}
