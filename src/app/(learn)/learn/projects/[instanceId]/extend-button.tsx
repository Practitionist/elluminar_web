"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { extendDueDate } from "@/actions/due-dates";
import { Button } from "@/components/ui/button";

export function ExtendButton({
  projectInstanceId,
  days,
}: {
  projectInstanceId: string;
  days: number;
}) {
  const router = useRouter();
  const { execute, isPending } = useAction(extendDueDate, {
    onSuccess: ({ data }) => {
      toast.success(`Your project is now due on ${data?.dueOn}`);
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={isPending}
      onClick={() => execute({ projectInstanceId })}
    >
      {isPending ? "Saving…" : `Add ${days} days`}
    </Button>
  );
}
