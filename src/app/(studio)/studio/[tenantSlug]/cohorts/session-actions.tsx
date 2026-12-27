"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { cancelLiveSession, rescheduleLiveSession, setLiveSessionLink } from "@/actions/live";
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
  hasLink,
}: {
  tenantSlug: string;
  liveSessionId: string;
  canMove: boolean;
  hasLink: boolean;
}) {
  const [open, setOpen] = useState(false);
  const reschedule = useAction(rescheduleLiveSession, {
    onSuccess: () => {
      toast.success("Class moved. Students have been told.");
      setOpen(false);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const [linkOpen, setLinkOpen] = useState(false);
  const setLink = useAction(setLiveSessionLink, {
    onSuccess: () => {
      toast.success("Link saved. Students have been told.");
      setLinkOpen(false);
    },
    onError: ({ error }) =>
      toast.error(error.serverError ?? error.validationErrors?.joinUrl?._errors?.[0] ?? "Failed"),
  });
  const cancel = useAction(cancelLiveSession, {
    onSuccess: () => toast.success("Class cancelled. Students have been told."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <span className="flex flex-wrap gap-2">
      <Dialog open={linkOpen} onOpenChange={setLinkOpen}>
        <DialogTrigger
          render={
            <Button variant={hasLink ? "ghost" : "default"} size="sm">
              {hasLink ? "Change link" : "Add link"}
            </Button>
          }
        />
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Meeting link</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const joinUrl = String(new FormData(e.currentTarget).get("joinUrl"));
              setLink.execute({ tenantSlug, liveSessionId, joinUrl });
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor={`link-${liveSessionId}`}>Google Meet, Zoom or Teams link</Label>
              <Input id={`link-${liveSessionId}`} name="joinUrl" type="url" required />
              <p className="text-muted-foreground text-xs">{FREE_MEET_HINT}</p>
            </div>
            <Button type="submit" disabled={setLink.isPending} className="w-full">
              {setLink.isPending ? "Saving…" : "Save link"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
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
          const question =
            "Cancel this class? Students are told, and this can't be undone. Our join page closes, but anyone who has the meeting's own link can use it until you delete the meeting in Google Meet, Zoom or Teams.";
          if (window.confirm(question)) {
            cancel.execute({ tenantSlug, liveSessionId });
          }
        }}
      >
        {cancel.isPending ? "Cancelling…" : "Cancel class"}
      </Button>
    </span>
  );
}
