"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { closeAsSpam } from "@/actions/complaints";
import { Button } from "@/components/ui/button";

export function SpamForm() {
  const { execute, isPending } = useAction(closeAsSpam, {
    onSuccess: ({ data }) => toast.success(`Closed: ${data?.closed ?? 0}`),
    onError: ({ error }) => toast.error(error.serverError ?? "Tick at least one."),
  });
  return (
    <form
      // The boxes on the page name this id in their `form`.
      id="not-complaints"
      onSubmit={(e) => {
        e.preventDefault();
        const complaintIds = new FormData(e.currentTarget).getAll("complaintId").map(String);
        if (
          complaintIds.length === 0 ||
          window.confirm(
            `Close ${complaintIds.length} as not a complaint? Nobody is written to, and they are deleted after 90 days.`,
          )
        ) {
          execute({ complaintIds });
        }
      }}
    >
      <Button type="submit" size="sm" variant="outline" disabled={isPending}>
        Close the ticked ones as not a complaint
      </Button>
    </form>
  );
}
