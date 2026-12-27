"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { leaveCourse } from "@/actions/learning";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

/** Only for a course the student joined for free, and holds in no other way. */
export function LeaveCourseButton({ enrollmentId, inCohort }: { enrollmentId: string; inCohort: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const leave = useAction(leaveCourse, {
    onSuccess: () => {
      toast.success("You left the course.");
      router.push("/learn");
    },
    onError: ({ error }) => toast.error(error.serverError ?? "That did not work. Try again."),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="ghost" size="sm" className="text-muted-foreground">
            Leave this course
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Leave this course?</DialogTitle>
        </DialogHeader>
        <p className="text-sm">
          It goes away from your dashboard, and you can&apos;t open its lessons. Your progress and any
          certificate stay.{" "}
          {inCohort
            ? "Your seat is given up. You can join again while the cohort is open, free and has a seat."
            : "You can join again while the course is offered for free, and go on where you were."}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>
            Stay
          </Button>
          <Button
            variant="destructive"
            disabled={leave.isPending || leave.hasSucceeded}
            onClick={() => leave.execute({ enrollmentId })}
          >
            {leave.isPending ? "Leaving…" : "Leave"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
