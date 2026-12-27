"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { reviewTenant } from "@/actions/tenant";
import { Pill, type PillTone } from "@/components/shared";
import { Button } from "@/components/ui/button";
import type { OrgSideStatus } from "@/generated/prisma/enums";
import type { OrgSide } from "@/lib/auth/tenant-access";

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
  const { execute, isPending } = useAction(reviewTenant, {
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
        <Button
          size="sm"
          variant="outline"
          disabled={isPending}
          aria-label={`Suspend ${what}`}
          onClick={() => execute({ tenantId, side, decision: "SUSPENDED" })}
        >
          Suspend
        </Button>
      )}
    </div>
  );
}
