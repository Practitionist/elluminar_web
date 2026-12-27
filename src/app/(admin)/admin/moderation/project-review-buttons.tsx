"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { reviewProject } from "@/actions/projects";
import { Button } from "@/components/ui/button";

import { ReasonDialog } from "./reason-dialog";

export function ProjectReviewButtons({
  projectId,
  seen,
}: {
  projectId: string;
  /** What this page shows, so a decision never covers a later edit. */
  seen: {
    versionId: string;
    versionUpdatedAt: Date;
    updatedAt: Date;
    licenceIds: string[];
  };
}) {
  const { execute, executeAsync, isPending } = useAction(reviewProject, {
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
      <ReasonDialog
        label="Send back"
        title="Send this version back?"
        effect="The author can change it and send it again. What is on sale stays on sale."
        disabled={isPending}
        onConfirm={async (reason) =>
          Boolean((await executeAsync({ projectId, seen, decision: "DRAFT", reason }))?.data)
        }
      />
    </div>
  );
}
