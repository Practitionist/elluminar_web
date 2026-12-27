"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { acknowledgeComplaint, closeComplaint } from "@/actions/complaints";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function ComplaintActions({ complaintId, unread }: { complaintId: string; unread: boolean }) {
  const [answer, setAnswer] = useState("");
  const acknowledge = useAction(acknowledgeComplaint, {
    onSuccess: ({ data }) =>
      data?.mailed
        ? toast.success("Confirmed, and the person has been told.")
        : toast.warning("Confirmed, but the email did not go out. Write to the person yourself."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const close = useAction(closeComplaint, {
    onSuccess: ({ data }) =>
      data?.mailed
        ? toast.success("Closed")
        : toast.warning("Closed, but the answer was not emailed. The daily job tries again."),
    onError: ({ error }) => toast.error(error.serverError ?? "Write the answer first."),
  });
  const busy = acknowledge.isPending || close.isPending;

  return (
    <div className="space-y-3 border-t border-border pt-3">
      {unread ? (
        <Button size="sm" disabled={busy} onClick={() => acknowledge.execute({ complaintId })}>
          I have read it: tell the person
        </Button>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor={`answer-${complaintId}`}>Your answer. The person gets exactly this.</Label>
        <Textarea
          id={`answer-${complaintId}`}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          maxLength={5000}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={busy || answer.trim().length < 10}
          onClick={() => close.execute({ complaintId, decision: "ANSWER", answer })}
        >
          Send the answer and close
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            if (window.confirm("Close this as not a complaint? Nobody is written to, and it is deleted after 90 days.")) {
              close.execute({ complaintId, decision: "SPAM" });
            }
          }}
        >
          Not a complaint
        </Button>
      </div>
    </div>
  );
}
