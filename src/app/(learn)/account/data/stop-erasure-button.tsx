"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { stopMyErasure } from "@/actions/privacy";
import { Button } from "@/components/ui/button";

import { showActionError } from "../action-error";

export function StopErasureButton() {
  const router = useRouter();
  const stop = useAction(stopMyErasure, {
    onSuccess: () => {
      toast.success("Stopped. Your account stays as it is.");
      router.refresh();
    },
    onError: showActionError,
  });
  return (
    <Button className="rounded-full" disabled={stop.isPending} onClick={() => stop.execute()}>
      Stop it and keep my account
    </Button>
  );
}
