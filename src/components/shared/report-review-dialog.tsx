"use client";

import Link from "next/link";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { reportReview } from "@/actions/reviews";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { REVIEW_REASONS, REVIEW_REMOVAL_REASONS } from "@/lib/reviews/rules";

export function ReportReviewDialog({ reviewId }: { reviewId: string }) {
  const [open, setOpen] = useState(false);
  const report = useAction(reportReview, {
    onSuccess: () => {
      toast.success("Thank you. Our staff will look at it.");
      setOpen(false);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "That did not work. Try again."),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="ghost" size="sm" className="-ml-2.5 text-muted-foreground">
            Report
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>What is wrong with this review or its answer?</DialogTitle>
        </DialogHeader>
        <p className="text-sm">
          Our staff read it and decide. A review is not taken down because it is negative. You need to be signed in; without
          an account, use the{" "}
          <Link href="/complaints" className="underline underline-offset-4">
            complaints page
          </Link>
          .
        </p>
        <div className="space-y-2">
          {REVIEW_REASONS.map((reason) => (
            <Button
              key={reason}
              variant="outline"
              className="h-auto w-full whitespace-normal py-2"
              disabled={report.isPending}
              onClick={() => report.execute({ reviewId, reason })}
            >
              {REVIEW_REMOVAL_REASONS[reason]}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
