"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { keepReview, publishReview, removeReviewAnswer, takeDownReview } from "@/actions/reviews";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { REVIEW_REASONS, REVIEW_REMOVAL_REASONS } from "@/lib/reviews/rules";

/** The review as staff have it on the page. One that changed since is not touched. */
type About = { reviewId: string; seen: string };

const DECISIONS = {
  publish: { action: publishReview, label: "Publish it" },
  keep: { action: keepReview, label: "Leave it as it is" },
  "put-back": { action: publishReview, label: "Put it back" },
};

export function ReviewDecision({ reviewId, seen, what }: About & { what: keyof typeof DECISIONS }) {
  const router = useRouter();
  const { action, label } = DECISIONS[what];
  const decide = useAction(action, {
    onSuccess: () => {
      toast.success("Saved");
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <Button
      size="sm"
      disabled={decide.isPending}
      onClick={() => decide.execute({ reviewId, seen: new Date(seen) })}
    >
      {label}
    </Button>
  );
}

const REMOVALS = {
  review: {
    action: takeDownReview,
    label: "Take it down",
    title: "Take this review down?",
    effect: "It disappears at once. Its writer reads the reason and can write a new one.",
  },
  answer: {
    action: removeReviewAnswer,
    label: "Remove the answer",
    title: "Remove the studio's answer?",
    effect: "It disappears at once and the review stays. The studio reads the reason and can answer again.",
  },
};

export function ReviewReasonDialog({ reviewId, seen, what }: About & { what: keyof typeof REMOVALS }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { action, label, title, effect } = REMOVALS[what];
  const remove = useAction(action, {
    onSuccess: () => {
      toast.success("Done, and they have been told.");
      setOpen(false);
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" variant="outline">
            {label}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <p className="text-sm">Choose why. {effect}</p>
        <div className="space-y-2">
          {REVIEW_REASONS.map((reason) => (
            <Button
              key={reason}
              variant="outline"
              className="h-auto w-full whitespace-normal py-2"
              disabled={remove.isPending}
              onClick={() => remove.execute({ reviewId, seen: new Date(seen), reason })}
            >
              {REVIEW_REMOVAL_REASONS[reason]}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
