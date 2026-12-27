"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { submitProjectForReview } from "@/actions/projects";
import { Button } from "@/components/ui/button";

/** Which version the author is looking at, what buyers get meanwhile, and the button that sends it to staff. */
export function VersionStatus({
  tenantSlug,
  projectId,
  number,
  state,
  onSaleNumber,
  gaps,
}: {
  tenantSlug: string;
  projectId: string;
  number: number;
  state: "draft" | "waiting" | "approved";
  /** The version buyers get now, or null while the project is off sale. */
  onSaleNumber: number | null;
  /** What is missing before the version can be sent for approval. */
  gaps: string[];
}) {
  const submit = useAction(submitProjectForReview, {
    onSuccess: () => toast.success("Sent for approval"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const canSend = state === "draft" || (state === "approved" && onSaleNumber === null);
  const meanwhile =
    onSaleNumber === null
      ? "The project is not on sale."
      : `Version ${onSaleNumber} stays on sale until our team approves this one.`;
  const text = {
    draft: `This is a draft. ${meanwhile}`,
    waiting: `It is waiting for our team. ${meanwhile}`,
    approved:
      onSaleNumber === null
        ? "Our team approved it, but the project is not on sale."
        : "It is on sale. If you change the brief, the steps, the reviews or the marking guide, you start the next version, and this one stays on sale until our team approves it.",
  }[state];

  return (
    <div className="border-border bg-card rounded-2xl border p-6 text-sm">
      <div className="flex items-center justify-between gap-3">
        <div className="text-base font-extrabold">What a buyer gets: version {number}</div>
        {canSend ? (
          <Button
            size="sm"
            className="rounded-full"
            disabled={submit.isPending || gaps.length > 0}
            onClick={() => submit.execute({ tenantSlug, projectId })}
          >
            {submit.isPending ? "Submitting…" : "Send for approval"}
          </Button>
        ) : null}
      </div>
      <p className="text-muted-foreground mt-1">
        {text} Students who have already started keep the version they started with.
      </p>
      {canSend && gaps.length > 0 ? (
        <div className="mt-3">
          <p className="font-semibold">Before you can send this version for approval:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
