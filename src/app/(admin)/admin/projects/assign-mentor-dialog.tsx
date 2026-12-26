"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { assignMentorToInstance } from "@/actions/mentor";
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
import { FREE_MEET_HINT, MEETING_LINK_MESSAGE } from "@/lib/meeting-link";
import { parseIstDateTime } from "@/lib/ist";

import { MentorSelect, type MentorOption } from "./mentor-select";

export function AssignMentorDialog({
  projectInstanceId,
  mentors,
}: {
  projectInstanceId: string;
  mentors: MentorOption[];
}) {
  const [open, setOpen] = useState(false);
  const [mentorId, setMentorId] = useState("");
  const { execute, isPending } = useAction(assignMentorToInstance, {
    onSuccess: () => {
      toast.success("Mentor assigned + kickoff scheduled");
      setOpen(false);
    },
    onError: ({ error }) =>
      toast.error(error.serverError ?? (error.validationErrors ? MEETING_LINK_MESSAGE : "Failed")),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm">Assign mentor</Button>} />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Assign mentor & schedule kickoff</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            if (!mentorId) {
              toast.error("Pick a mentor");
              return;
            }
            execute({
              projectInstanceId,
              mentorProfileId: mentorId,
              kickoffAt: parseIstDateTime(String(form.get("kickoffAt"))),
              joinUrl: String(form.get("joinUrl") ?? ""),
            });
          }}
          className="space-y-4"
        >
          <MentorSelect mentors={mentors} value={mentorId} onChange={setMentorId} />
          <div className="space-y-2">
            <Label htmlFor="kickoffAt">Kickoff, Indian time (refundable until then)</Label>
            <Input id="kickoffAt" name="kickoffAt" type="datetime-local" required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="joinUrl">Meeting link (or leave it to the mentor)</Label>
            <Input
              id="joinUrl"
              name="joinUrl"
              type="url"
              placeholder="https://meet.google.com/…"
            />
            <p className="text-muted-foreground text-xs">{FREE_MEET_HINT}</p>
          </div>
          <Button type="submit" disabled={isPending} className="w-full">
            {isPending ? "Assigning…" : "Assign & schedule"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
