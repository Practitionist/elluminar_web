"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { reviewCourse } from "@/actions/course";
import { Button } from "@/components/ui/button";

import { ReasonDialog } from "../../reason-dialog";

export function CourseReviewButtons({
  courseId,
  seen,
}: {
  courseId: string;
  /** What this page shows, so an approval never covers a later edit. */
  seen: { updatedAt: Date; changedAt: Date | null };
}) {
  const { execute, executeAsync, isPending } = useAction(reviewCourse, {
    onSuccess: () => toast.success("Decision recorded"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <div className="flex gap-2">
      <Button
        size="sm"
        disabled={isPending}
        onClick={() => execute({ courseId, seen, decision: "PUBLISHED" })}
      >
        Publish
      </Button>
      <ReasonDialog
        label="Send back"
        title="Send this course back?"
        effect="The studio can change it and send it again."
        disabled={isPending}
        onConfirm={async (reason) =>
          Boolean((await executeAsync({ courseId, seen, decision: "DRAFT", reason }))?.data)
        }
      />
    </div>
  );
}
