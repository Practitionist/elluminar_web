"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { decideAppeal } from "@/actions/appeals";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import { MentorSelect, type MentorOption } from "./mentor-select";

export function AppealDecision({
  appealId,
  mentors,
  gaveTheMarking,
}: {
  appealId: string;
  mentors: MentorOption[];
  /** This person gave the marking that is appealed, so they can only accept. */
  gaveTheMarking: boolean;
}) {
  const [open, setOpen] = useState<"accept" | "decline" | null>(null);
  const [mentorId, setMentorId] = useState("");
  const { execute, isPending } = useAction(decideAppeal, {
    onSuccess: () => {
      toast.success("Decision saved. The student has been told.");
      setOpen(null);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <div className="flex flex-wrap gap-2">
      <Dialog open={open === "accept"} onOpenChange={(o) => setOpen(o ? "accept" : null)}>
        <DialogTrigger render={<Button size="sm">Accept</Button>} />
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Have a different mentor mark it</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <MentorSelect mentors={mentors} value={mentorId} onChange={setMentorId} />
            <p className="text-muted-foreground text-xs">
              This allows one extra review. The new mentor earns the usual fee for a final marking,
              paid by the platform, and the first mentor keeps theirs. The new result replaces the
              first one and is final.
            </p>
            <Button
              className="w-full"
              disabled={isPending || !mentorId}
              onClick={() => execute({ decision: "ACCEPTED", appealId, mentorProfileId: mentorId })}
            >
              {isPending ? "Saving…" : "Accept the appeal"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {gaveTheMarking ? (
        <p className="text-muted-foreground w-full text-xs">
          You gave this final marking, so you can accept the appeal but not decline it.
        </p>
      ) : (
        <Dialog open={open === "decline"} onOpenChange={(o) => setOpen(o ? "decline" : null)}>
          <DialogTrigger
            render={
              <Button size="sm" variant="outline">
                Decline
              </Button>
            }
          />
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Decline the appeal</DialogTitle>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const note = String(new FormData(e.currentTarget).get("note") ?? "").trim();
                if (note.length < 20) {
                  toast.error("Explain the decision in a sentence or two.");
                  return;
                }
                execute({ decision: "DECLINED", appealId, note });
              }}
            >
              <Label htmlFor={`note-${appealId}`}>
                Why the marking stands. The student reads this.
              </Label>
              <Textarea id={`note-${appealId}`} name="note" rows={4} maxLength={3000} required />
              <Button type="submit" className="w-full" disabled={isPending}>
                {isPending ? "Saving…" : "Decline the appeal"}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
