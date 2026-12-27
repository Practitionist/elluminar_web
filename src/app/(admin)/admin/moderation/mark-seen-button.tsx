"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { markChangeSeen } from "@/actions/moderation";
import { Button } from "@/components/ui/button";

export function MarkSeenButton({
  changeId,
  lastChangedAt,
}: {
  changeId: string;
  /** What this page shows, so a later change stays on the list. */
  lastChangedAt: Date;
}) {
  const { execute, isPending } = useAction(markChangeSeen, {
    onSuccess: () => toast.success("Marked as seen"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={isPending}
      onClick={() => execute({ changeId, lastChangedAt })}
    >
      Mark as seen
    </Button>
  );
}
