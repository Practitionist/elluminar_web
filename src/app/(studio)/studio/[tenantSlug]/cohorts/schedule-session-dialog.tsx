"use client";

import { Plus } from "lucide-react";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { scheduleLiveSession } from "@/actions/live";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseIstDateTime } from "@/lib/ist";
import { FREE_MEET_HINT } from "@/lib/meeting-link";

export function ScheduleSessionDialog({
  tenantSlug,
  cohortId,
}: {
  tenantSlug: string;
  cohortId: string;
}) {
  const [open, setOpen] = useState(false);
  const { execute, isPending } = useAction(scheduleLiveSession, {
    onSuccess: () => {
      toast.success("Session scheduled — students have been notified.");
      setOpen(false);
    },
    onError: ({ error }) =>
      toast.error(
        error.serverError ?? error.validationErrors?.joinUrl?._errors?.[0] ?? "Failed",
      ),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="outline" size="sm" className="rounded-full">
            <Plus className="size-3.5" />
            Live session
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Schedule a live session</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            execute({
              tenantSlug,
              cohortId,
              title: String(form.get("title")),
              scheduledStartAt: parseIstDateTime(String(form.get("startsAt"))),
              durationMin: Number(form.get("durationMin") || 90),
              joinUrl: String(form.get("joinUrl") || ""),
            });
          }}
          className="space-y-4"
        >
          <div className="space-y-2">
            <Label htmlFor="title">Title</Label>
            <Input id="title" name="title" required placeholder="Week 3: System design deep-dive" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="startsAt">Starts (IST)</Label>
              <Input id="startsAt" name="startsAt" type="datetime-local" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="durationMin">Duration (min)</Label>
              <Input id="durationMin" name="durationMin" type="number" min={15} defaultValue={90} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="joinUrl">Meeting link</Label>
            <Input id="joinUrl" name="joinUrl" type="url" required placeholder="Google Meet, Zoom or Teams link" />
            <p className="text-xs text-muted-foreground">{FREE_MEET_HINT}</p>
          </div>
          <Button type="submit" disabled={isPending} className="w-full rounded-full">
            {isPending ? "Scheduling…" : "Schedule"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
