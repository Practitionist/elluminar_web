"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { deleteReview } from "@/actions/reviews";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { REVIEW_VERSION_DAYS } from "@/lib/reviews/rules";

export function DeleteReviewButton({ productId }: { productId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const remove = useAction(deleteReview, {
    onSuccess: () => {
      toast.success("Your review is deleted.");
      router.push("/learn/reviews");
    },
    onError: ({ error }) => toast.error(error.serverError ?? "That did not work. Try again."),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="ghost" size="sm" className="text-muted-foreground">
            Delete my review
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete your review?</DialogTitle>
        </DialogHeader>
        <p className="text-sm">
          It disappears from the page at once, with the studio&apos;s answer to it. We keep the text for {REVIEW_VERSION_DAYS}{" "}
          days in case of a complaint, where nobody else sees it.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>
            Keep it
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending || remove.hasSucceeded}
            onClick={() => remove.execute({ productId })}
          >
            {remove.isPending ? "Deleting…" : "Delete"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
