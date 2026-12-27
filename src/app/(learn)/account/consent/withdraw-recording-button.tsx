"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { withdrawRecordingConsent } from "@/actions/recordings";
import { Button } from "@/components/ui/button";

import { showActionError } from "../action-error";

export function WithdrawRecordingButton({ liveSessionId }: { liveSessionId: string }) {
  const withdraw = useAction(withdrawRecordingConsent, {
    onSuccess: () => toast.success("Taken back. The recording is hidden."),
    onError: showActionError,
  });
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={withdraw.isPending}
      onClick={() => withdraw.execute({ liveSessionId })}
    >
      Take back
    </Button>
  );
}
