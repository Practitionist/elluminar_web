"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { cancelLiveSession, rescheduleLiveSession } from "@/actions/live";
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

export function SessionActions({
  tenantSlug,
  liveSessionId,
  canMove,
}: {
  tenantSlug: string;
  liveSessionId: string;
  canMove: boolean;
}) {
  const [open, setOpen] = useState(false);
  const reschedule = useAction(rescheduleLiveSession, {
    onSuccess: () => {
      toast.success("Class moved. Learners have been told.");
      setOpen(false);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const cancel = useAction(cancelLiveSession, {
    onSuccess: () => toast.success("Class cancelled. Learners have been told."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <span className="flex gap-2">
      {canMove ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger
            render={
              <Button variant="outline" size="sm">
                Reschedule
              </Button>
            }
          />
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Move this class</DialogTitle>
            </DialogHeader>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const startsAt = String(new FormData(e.currentTarget).get("startsAt"));
                reschedule.execute({
                  tenantSlug,
                  liveSessionId,
                  scheduledStartAt: parseIstDateTime(startsAt),
                });
              }}
              className="space-y-4"
            >
              <div className="space-y-2">
                <Label htmlFor={`move-${liveSessionId}`}>New start (IST)</Label>
                <Input id={`move-${liveSessionId}`} name="startsAt" type="datetime-local" required />
                <p className="text-muted-foreground text-xs">
                  The length and the meeting link stay the same. {FREE_MEET_HINT}
                </p>
              </div>
              <Button type="submit" disabled={reschedule.isPending} className="w-full">
                {reschedule.isPending ? "Saving…" : "Move class"}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        disabled={cancel.isPending}
        onClick={() => {
          if (window.confirm("Cancel this class? Learners are told, and this can't be undone.")) {
            cancel.execute({ tenantSlug, liveSessionId });
          }
        }}
      >
        {cancel.isPending ? "Cancelling…" : "Cancel class"}
      </Button>
    </span>
  );
}
