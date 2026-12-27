"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { saveVideoLimits } from "@/actions/video";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function VideoLimitsForm({
  studioMinutes,
  monthlyMinutes,
}: {
  studioMinutes: number;
  monthlyMinutes: number;
}) {
  const { execute, isPending } = useAction(saveVideoLimits, {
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
          videoStudioMinutes: Number(form.get("videoStudioMinutes")),
          videoMonthlyMinutes: Number(form.get("videoMonthlyMinutes")),
        });
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="videoStudioMinutes">Minutes one studio can keep</Label>
        <Input
          id="videoStudioMinutes"
          name="videoStudioMinutes"
          type="number"
          min={1}
          max={1_000_000}
          defaultValue={studioMinutes}
          required
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="videoMonthlyMinutes">Minutes watched per month before staff are warned</Label>
        <Input
          id="videoMonthlyMinutes"
          name="videoMonthlyMinutes"
          type="number"
          min={1}
          max={100_000_000}
          defaultValue={monthlyMinutes}
          required
        />
      </div>
      <Button type="submit" variant="outline" disabled={isPending}>
        {isPending ? "Saving…" : "Save limits"}
      </Button>
    </form>
  );
}
