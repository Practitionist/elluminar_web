"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { addProjectTime } from "@/actions/due-dates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Days for a student who has used their own extension, or needs more. */
export function AddTimeForm({ projectInstanceId, dueAt }: { projectInstanceId: string; dueAt: Date }) {
  const { execute, isPending } = useAction(addProjectTime, {
    onSuccess: () => toast.success("Time added. The student has been told."),
    onError: ({ error }) =>
      toast.error(error.serverError ?? "Enter a whole number of days, from 1 to 90."),
  });
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const days = Number(new FormData(e.currentTarget).get("days"));
        execute({ projectInstanceId, dueAt, days });
      }}
    >
      <Input
        name="days"
        type="number"
        min={1}
        max={90}
        required
        defaultValue={14}
        aria-label="Days to add"
        className="h-8 w-20"
      />
      <Button size="sm" variant="outline" type="submit" disabled={isPending}>
        {isPending ? "Saving…" : "Add days"}
      </Button>
    </form>
  );
}
