"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { confirmOrganizationNotice } from "@/actions/account";
import { Button } from "@/components/ui/button";

import { showActionError } from "../action-error";

export function ConfirmNoticeButton({
  organizationId,
  notice,
}: {
  organizationId: string;
  notice: string;
}) {
  const { execute, isPending } = useAction(confirmOrganizationNotice, {
    onSuccess: () => toast.success("Noted."),
    onError: showActionError,
  });
  return (
    <Button
      size="sm"
      variant="outline"
      className="rounded-full"
      disabled={isPending}
      onClick={() => execute({ organizationId, notice })}
    >
      {isPending ? "Saving…" : "I have read it"}
    </Button>
  );
}
