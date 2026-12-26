"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { withdrawMarketingConsent } from "@/actions/account";
import { Button } from "@/components/ui/button";

import { showActionError } from "../action-error";

export function WithdrawMarketingButton() {
  const router = useRouter();
  const withdraw = useAction(withdrawMarketingConsent, {
    onSuccess: () => {
      toast.success("We will not send you marketing email.");
      router.refresh();
    },
    onError: showActionError,
  });
  return (
    <Button
      variant="outline"
      className="rounded-full"
      disabled={withdraw.isPending}
      onClick={() => withdraw.execute()}
    >
      Withdraw
    </Button>
  );
}
