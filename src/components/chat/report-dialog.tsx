"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { reportChat } from "@/actions/chat";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const REASONS = {
  HARASSMENT: "Insulting, threatening or unwanted",
  OFF_PLATFORM: "Asks for contact or payment outside the platform",
  SPAM: "Advertising or spam",
  OTHER: "Something else",
} as const;
type Reason = keyof typeof REASONS;

/** `messageRef` is null for the chat as a whole. */
export function ReportDialog({
  chatId,
  messageRef,
  onClose,
}: {
  chatId: string;
  messageRef: string | null;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<Reason>("HARASSMENT");
  const [details, setDetails] = useState("");
  const { execute, isPending } = useAction(reportChat, {
    onSuccess: () => {
      toast.success("Thank you. Our team will look at it.");
      onClose();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "The report could not be sent."),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{messageRef ? "Report this message" : "Report this chat"}</DialogTitle>
          <DialogDescription>
            Our team can then read this chat, also messages that were deleted. The others are not told
            who reported it.
          </DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-2 text-sm">
          <legend className="mb-1 font-semibold">What is wrong?</legend>
          {(Object.keys(REASONS) as Reason[]).map((key) => (
            <label key={key} className="flex items-center gap-2">
              <input
                type="radio"
                name="reason"
                className="accent-primary size-4"
                checked={reason === key}
                onChange={() => setReason(key)}
              />
              {REASONS[key]}
            </label>
          ))}
        </fieldset>
        <div className="space-y-1">
          <Label htmlFor="report-details">Anything we should know (optional)</Label>
          <Textarea
            id="report-details"
            maxLength={2000}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={isPending}
            onClick={() =>
              execute({ chatId, messageRef: messageRef ?? undefined, reason, details: details || undefined })
            }
          >
            Send report
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
