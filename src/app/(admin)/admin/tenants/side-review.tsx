"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { reviewTenant } from "@/actions/tenant";
import { Pill, type PillTone } from "@/components/shared";
import { Button } from "@/components/ui/button";
import type { OrgSideStatus } from "@/generated/prisma/enums";
import type { OrgSide } from "@/lib/auth/tenant-access";

import { ReasonDialog } from "../moderation/reason-dialog";

const TONE: Record<Exclude<OrgSideStatus, "NONE">, PillTone> = {
  PENDING: "distinction",
  APPROVED: "success",
  SUSPENDED: "destructive",
};

/** The state of an organization's selling or buying side, and what staff can do about it. */
export function SideReview({
  tenantId,
  side,
  status,
}: {
  tenantId: string;
  side: OrgSide;
  status: OrgSideStatus;
}) {
  const { execute, executeAsync, isPending } = useAction(reviewTenant, {
    onSuccess: () => toast.success("Decision recorded"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  if (status === "NONE") return <span className="text-muted-foreground text-sm">No</span>;

  const what = side === "sell" ? "selling" : "buying";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Pill tone={TONE[status]}>{status.toLowerCase()}</Pill>
      {status !== "APPROVED" && (
        <Button
          size="sm"
          disabled={isPending}
          aria-label={`Approve ${what}`}
          onClick={() => execute({ tenantId, side, decision: "APPROVED" })}
        >
          Approve
        </Button>
      )}
      {status !== "SUSPENDED" && (
        <ReasonDialog
          label={status === "PENDING" ? "Refuse" : "Suspend"}
          about={`${status === "PENDING" ? "Refuse" : "Suspend"} ${what}`}
          title={status === "PENDING" ? "Refuse this application" : `Suspend ${what}`}
          effect={
            status === "PENDING"
              ? "The owner gets the answer as a notice and by email, with your reason."
              : "It stops at once. The owner gets a notice and an email with your reason."
          }
          reader="The owner"
          disabled={isPending}
          onConfirm={async (reason) =>
            Boolean((await executeAsync({ tenantId, side, decision: "SUSPENDED", reason })).data)
          }
        />
      )}
    </div>
  );
}
