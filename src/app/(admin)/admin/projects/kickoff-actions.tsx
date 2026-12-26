"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { cancelKickoff, rescheduleKickoff } from "@/actions/mentor";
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

/** For a kickoff that has not been held. `scheduled`: it has a time, which can be cancelled. */
export function KickoffActions({
  projectInstanceId,
  scheduled,
}: {
  projectInstanceId: string;
  scheduled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const reschedule = useAction(rescheduleKickoff, {
    onSuccess: () => {
      toast.success("Kickoff saved. The learner has been told.");
      setOpen(false);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const cancel = useAction(cancelKickoff, {
    onSuccess: () => toast.success("Kickoff cancelled. The learner has been told."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const title = scheduled ? "Reschedule kickoff" : "Schedule kickoff";

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger
          render={
            <Button size="sm" variant={scheduled ? "outline" : "default"}>
              {title}
            </Button>
          }
        />
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const kickoffAt = String(new FormData(e.currentTarget).get("kickoffAt"));
              reschedule.execute({ projectInstanceId, kickoffAt: parseIstDateTime(kickoffAt) });
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor={`move-${projectInstanceId}`}>New kickoff (IST)</Label>
              <Input
                id={`move-${projectInstanceId}`}
                name="kickoffAt"
                type="datetime-local"
                required
              />
              <p className="text-muted-foreground text-xs">
                It can&apos;t be earlier than the time the learner was given. They can ask for a
                full refund until the new one.
              </p>
            </div>
            <Button type="submit" disabled={reschedule.isPending} className="w-full">
              {reschedule.isPending ? "Saving…" : "Save"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      {scheduled ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={cancel.isPending}
          onClick={() => {
            if (window.confirm("Cancel this kickoff? Work stays closed until a new time is set.")) {
              cancel.execute({ projectInstanceId });
            }
          }}
        >
          {cancel.isPending ? "Cancelling…" : "Cancel kickoff"}
        </Button>
      ) : null}
    </>
  );
}
