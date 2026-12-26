"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { recordKickoffOutcome, setKickoffLink } from "@/actions/kickoff";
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
import { FREE_MEET_HINT, MEETING_LINK_MESSAGE } from "@/lib/meeting-link";
import { KICKOFF_OUTCOMES, type KickoffOutcome } from "@/lib/validation/mentor";

/**
 * For a kickoff that has not been held, or was missed. `scheduled`: it has a time that is still ahead.
 * `canCancel`: staff only.
 */
export function KickoffActions({
  projectInstanceId,
  scheduled,
  canCancel = false,
}: {
  projectInstanceId: string;
  scheduled: boolean;
  canCancel?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const reschedule = useAction(rescheduleKickoff, {
    onSuccess: () => {
      toast.success("Kickoff saved. The student has been told.");
      setOpen(false);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const cancel = useAction(cancelKickoff, {
    onSuccess: () => toast.success("Kickoff cancelled. The student has been told."),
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
                It can&apos;t be earlier than the time the student was given. If the project has not
                started, or the mentor missed the kickoff, a student who paid can ask for a full
                refund until then. After a student missed it, this is their one free new call, and
                their refund and due date stay as they are.
              </p>
            </div>
            <Button type="submit" disabled={reschedule.isPending} className="w-full">
              {reschedule.isPending ? "Saving…" : "Save"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      {scheduled && canCancel ? (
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

/** For a kickoff with a mentor. `hasLink`: it has a link, which stays on the server. */
export function KickoffLinkDialog({
  projectInstanceId,
  hasLink,
}: {
  projectInstanceId: string;
  hasLink: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { execute, isPending } = useAction(setKickoffLink, {
    onSuccess: () => {
      toast.success("Meeting link saved");
      setOpen(false);
    },
    onError: ({ error }) =>
      toast.error(error.serverError ?? (error.validationErrors ? MEETING_LINK_MESSAGE : "Failed")),
  });
  const title = hasLink ? "Change meeting link" : "Add meeting link";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" variant={hasLink ? "outline" : "default"}>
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
            const joinUrl = String(new FormData(e.currentTarget).get("joinUrl"));
            execute({ projectInstanceId, joinUrl });
          }}
          className="space-y-4"
        >
          <div className="space-y-2">
            <Label htmlFor={`link-${projectInstanceId}`}>Google Meet, Zoom or Teams link</Label>
            <Input
              id={`link-${projectInstanceId}`}
              name="joinUrl"
              type="url"
              placeholder="https://meet.google.com/…"
              required
            />
            <p className="text-muted-foreground text-xs">
              Only the student and the mentor can join, through our page. {FREE_MEET_HINT}
            </p>
          </div>
          <Button type="submit" disabled={isPending} className="w-full">
            {isPending ? "Saving…" : "Save"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Reports what happened at a kickoff whose time has come. `recorded`: staff correct a report. */
export function KickoffOutcomeButtons({
  projectInstanceId,
  recorded,
  only,
}: {
  projectInstanceId: string;
  recorded: KickoffOutcome | null;
  /** Offers just this one. */
  only?: KickoffOutcome;
}) {
  const { execute, isPending } = useAction(recordKickoffOutcome, {
    onSuccess: () => toast.success("Recorded. The student has been told."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <div className="flex flex-wrap gap-2">
      {(Object.keys(KICKOFF_OUTCOMES) as KickoffOutcome[])
        .filter((outcome) => outcome !== recorded && (!only || outcome === only))
        .map((outcome) => (
          <Button
            key={outcome}
            size="sm"
            variant="outline"
            disabled={isPending}
            onClick={() => {
              if (window.confirm(
                  `${KICKOFF_OUTCOMES[outcome]}? The student will be told.${outcome === "MENTOR_ABSENT" ? " Work stops, and a student who paid can ask for a full refund, until a new kickoff has been held." : ""}`,
                )) {
                execute({ projectInstanceId, outcome });
              }
            }}
          >
            {KICKOFF_OUTCOMES[outcome]}
          </Button>
        ))}
    </div>
  );
}
