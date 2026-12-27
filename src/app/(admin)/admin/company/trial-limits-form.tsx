"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { saveTrialLimits } from "@/actions/trial";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function TrialLimitsForm({
  maxStudents,
  maxDays,
}: {
  maxStudents: number;
  maxDays: number;
}) {
  const { execute, isPending } = useAction(saveTrialLimits, {
    onSuccess: () => toast.success("Limits saved"),
    onError: showActionError,
  });
  return (
    <form
      className="flex flex-wrap items-end gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        execute({
          trialMaxStudents: Number(form.get("trialMaxStudents")),
          trialMaxDays: Number(form.get("trialMaxDays")),
        });
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="trialMaxStudents">Most students</Label>
        <Input
          id="trialMaxStudents"
          name="trialMaxStudents"
          type="number"
          min={1}
          max={500}
          defaultValue={maxStudents}
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="trialMaxDays">Most days</Label>
        <Input
          id="trialMaxDays"
          name="trialMaxDays"
          type="number"
          min={1}
          max={366}
          defaultValue={maxDays}
          required
        />
      </div>
      <Button type="submit" variant="outline" disabled={isPending}>
        {isPending ? "Saving…" : "Save limits"}
      </Button>
    </form>
  );
}
