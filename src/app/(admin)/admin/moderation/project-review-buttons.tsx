"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { reviewProject } from "@/actions/projects";
import { Button } from "@/components/ui/button";

export function ProjectReviewButtons({
  projectId,
  seen,
}: {
  projectId: string;
  /** What this page shows, so a decision never covers a later edit. */
  seen: {
    stepsVersion: number;
    rubricId: string;
    includedReviews: number;
    updatedAt: Date;
    licenceIds: string[];
  };
}) {
  const { execute, isPending } = useAction(reviewProject, {
    onSuccess: () => toast.success("Decision recorded"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <div className="flex justify-end gap-2">
      <Button
        size="sm"
        disabled={isPending}
        onClick={() => execute({ projectId, seen, decision: "PUBLISHED" })}
      >
        Publish
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={isPending}
        onClick={() => execute({ projectId, seen, decision: "DRAFT" })}
      >
        Send back
      </Button>
    </div>
  );
}
