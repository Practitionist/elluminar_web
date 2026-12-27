"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { removeDiscussion } from "@/actions/moderation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { REMOVAL_REASONS, type RemovalReason } from "@/lib/validation/moderation";

/** For staff only: removes the question with its whole discussion, or one reply. */
export function RemoveDiscussionDialog({
  what,
  id,
  courseId,
}: {
  what: "THREAD" | "POST";
  id: string;
  courseId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const remove = useAction(removeDiscussion, {
    onSuccess: () => {
      toast.success("Removed. Its author has been told.");
      setOpen(false);
      if (what === "THREAD") router.push(`/learn/courses/${courseId}/discussions`);
      else router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" variant="outline">
            {what === "THREAD" ? "Remove this question" : "Remove this reply"}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {what === "THREAD" ? "Remove this question and its replies?" : "Remove this reply?"}
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm">Choose why. Its author reads the reason, and it disappears at once.</p>
        <div className="space-y-2">
          {(Object.keys(REMOVAL_REASONS) as RemovalReason[]).map((reason) => (
            <Button
              key={reason}
              variant="outline"
              className="h-auto w-full whitespace-normal py-2"
              disabled={remove.isPending}
              onClick={() => remove.execute({ what, id, reason })}
            >
              {REMOVAL_REASONS[reason]}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
