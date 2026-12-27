"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { takeOffline } from "@/actions/moderation";

import { ReasonDialog } from "./reason-dialog";

export function TakeOfflineDialog({
  itemType,
  itemId,
  title,
}: {
  itemType: "COURSE" | "PROJECT";
  itemId: string;
  title: string;
}) {
  const { executeAsync, isPending } = useAction(takeOffline, {
    onSuccess: () => toast.success("Taken off sale. The studio has been told."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <ReasonDialog
      label="Take off sale"
      title={`Take “${title}” off sale?`}
      effect="It leaves the catalogue at once and nobody new can buy it. People who already have it keep it. It comes back only after a new approval."
      disabled={isPending}
      onConfirm={async (reason) =>
        Boolean((await executeAsync({ itemType, itemId, reason }))?.data)
      }
    />
  );
}
