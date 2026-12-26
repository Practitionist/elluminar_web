"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import {
  grantReviewRound,
  markMentorUnavailable,
  replaceMentor,
  withdrawInstance,
} from "@/actions/mentor";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { parseIstDateTime } from "@/lib/ist";
import { MENTOR_CHANGE_REASONS, type MentorChangeReason } from "@/lib/validation/mentor";

import { MentorSelect, type MentorOption } from "./mentor-select";

function ReasonSelect({
  value,
  onChange,
}: {
  value: MentorChangeReason;
  onChange: (reason: MentorChangeReason) => void;
}) {
  return (
    <div className="space-y-2">
      <Label>Why the current mentor leaves</Label>
      <Select
        value={value}
        onValueChange={(v) => onChange((v as MentorChangeReason | null) ?? "UNAVAILABLE")}
      >
        <SelectTrigger>
          <SelectValue>{(v: MentorChangeReason) => MENTOR_CHANGE_REASONS[v]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {Object.entries(MENTOR_CHANGE_REASONS).map(([reason, label]) => (
            <SelectItem key={reason} value={reason}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function ReplaceMentorDialog({
  projectInstanceId,
  mentors,
  vacant,
  kickoff,
}: {
  projectInstanceId: string;
  mentors: MentorOption[];
  vacant: boolean;
  /** Whether a new kickoff time can be given: not once it was held, needed once it was missed. */
  kickoff: "held" | "ahead" | "missed";
}) {
  const [open, setOpen] = useState(false);
  const [mentorId, setMentorId] = useState("");
  const [reason, setReason] = useState<MentorChangeReason>("UNAVAILABLE");
  const { execute, isPending } = useAction(replaceMentor, {
    onSuccess: () => {
      toast.success("New mentor assigned");
      setOpen(false);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" variant={vacant ? "default" : "outline"}>
            {vacant ? "Assign new mentor" : "Replace mentor"}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{vacant ? "Assign a new mentor" : "Replace the mentor"}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!mentorId) {
              toast.error("Pick a mentor");
              return;
            }
            const kickoffAt = String(new FormData(e.currentTarget).get("kickoffAt") ?? "");
            execute({
              projectInstanceId,
              mentorProfileId: mentorId,
              reason: vacant ? undefined : reason,
              kickoffAt: kickoffAt ? parseIstDateTime(kickoffAt) : undefined,
            });
          }}
          className="space-y-4"
        >
          <MentorSelect mentors={mentors} value={mentorId} onChange={setMentorId} />
          {vacant ? null : <ReasonSelect value={reason} onChange={setReason} />}
          {kickoff === "held" ? null : (
            <div className="space-y-2">
              <Label htmlFor={`kickoff-${projectInstanceId}`}>
                {kickoff === "missed"
                  ? "New kickoff, Indian time (the old one was missed)"
                  : "New kickoff, Indian time (leave empty to keep it as it is)"}
              </Label>
              <Input
                id={`kickoff-${projectInstanceId}`}
                name="kickoffAt"
                type="datetime-local"
                required={kickoff === "missed"}
              />
            </div>
          )}
          <p className="text-muted-foreground text-xs">
            Waiting reviews move to the new mentor, who gets 3 days, and the due date moves by the
            days without a mentor and the days a review was late. Completed reviews and their fees stay as they are.
          </p>
          <Button type="submit" disabled={isPending} className="w-full">
            {isPending ? "Saving…" : "Assign"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function MarkUnavailableDialog({ projectInstanceId }: { projectInstanceId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<MentorChangeReason>("UNAVAILABLE");
  const { execute, isPending } = useAction(markMentorUnavailable, {
    onSuccess: () => {
      toast.success("Mentor taken off. The project now needs a new one.");
      setOpen(false);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" variant="ghost">
            Mark unavailable
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Take the mentor off this project</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <ReasonSelect value={reason} onChange={setReason} />
          <p className="text-muted-foreground text-xs">
            The student is told now, and their wait counts from now. After 7 days without a new
            mentor they may choose a full refund. This can&apos;t be undone; assign a mentor to end
            it.
          </p>
          <Button
            variant="destructive"
            disabled={isPending}
            className="w-full"
            onClick={() => execute({ projectInstanceId, reason })}
          >
            {isPending ? "Saving…" : "Take off"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function WithdrawButton({ projectInstanceId }: { projectInstanceId: string }) {
  const { execute, isPending } = useAction(withdrawInstance, {
    onSuccess: () => toast.success("Project withdrawn"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={isPending}
      onClick={() => {
        if (window.confirm("Withdraw this student from the project? This can't be undone.")) {
          execute({ projectInstanceId });
        }
      }}
    >
      {isPending ? "Withdrawing…" : "Withdraw"}
    </Button>
  );
}

export function GrantReviewRoundButton({
  projectInstanceId,
  extraReviews,
  failed = false,
}: {
  projectInstanceId: string;
  /** Allowed so far, so a click on an old page does not allow a second one. */
  extraReviews: number;
  /** The run ended with a FAIL: it can also be opened for another mentor. */
  failed?: boolean;
}) {
  const { execute, isPending } = useAction(grantReviewRound, {
    onSuccess: () => toast.success("One more review allowed. The student has been told."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const allow = (question: string, findNewMentor: boolean) => {
    if (window.confirm(`${question} The mentor earns another review fee for it.`)) {
      execute({ projectInstanceId, extraReviews, findNewMentor });
    }
  };
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={isPending}
        onClick={() => allow("Allow one more mentor review?", false)}
      >
        {isPending ? "Saving…" : "Allow one more review"}
      </Button>
      {failed ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={isPending}
          onClick={() =>
            allow(
              "Allow one more review and take the current mentor off? The project then needs a new mentor, whom you assign in the list above.",
              true,
            )
          }
        >
          Allow, with another mentor
        </Button>
      ) : null}
    </div>
  );
}
