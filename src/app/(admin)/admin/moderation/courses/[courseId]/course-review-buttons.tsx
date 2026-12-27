"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { reviewCourse } from "@/actions/course";
import { Button } from "@/components/ui/button";
import type { Revision } from "@/lib/validation/moderation";

import { ReasonDialog } from "../../reason-dialog";

export function CourseReviewButtons({
  courseId,
  seen,
  changed,
}: {
  courseId: string;
  /** The revision this review started with, so an approval never covers a later edit. */
  seen: Revision;
  /** The studio has changed it since. */
  changed: boolean;
}) {
  const { execute, executeAsync, isPending } = useAction(reviewCourse, {
    onSuccess: () => toast.success("Decision recorded"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <div className="flex gap-2">
      <Button
        size="sm"
        disabled={isPending || changed}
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
