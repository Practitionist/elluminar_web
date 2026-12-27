"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { setProjectAuthor } from "@/actions/projects";
import { NamingNote } from "@/components/studio/naming-note";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { NameChoice } from "@/lib/content-names";

export function AuthorForm({
  tenantSlug,
  projectId,
  canEdit,
  choices,
  current,
}: {
  tenantSlug: string;
  projectId: string;
  canEdit: boolean;
  choices: NameChoice[];
  current: { userId: string; name: string } | null;
}) {
  const router = useRouter();
  const { execute, isPending } = useAction(setProjectAuthor, {
    onSuccess: () => {
      toast.success("Author saved");
      router.refresh();
    },
    onError: ({ error }) => 
      toast.error(error.serverError ?? error.validationErrors?.userId?._errors?.[0] ?? "Save failed"),
  });
  const left = current && !choices.some((c) => c.userId === current.userId) ? current : null;

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <h2 className="text-base font-extrabold">Author</h2>
      <NamingNote />
      {canEdit ? (
        <form
          className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const userId = String(new FormData(e.currentTarget).get("author") ?? "");
            execute({ tenantSlug, projectId, userId: userId || null });
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="author">Who wrote this project</Label>
            <select
              id="author"
              name="author"
              key={current?.userId ?? ""}
              defaultValue={current?.userId ?? ""}
              className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
            >
              <option value="">Nobody named</option>
              {left ? <option value={left.userId}>{left.name} (no longer teaches here)</option> : null}
              {choices.map((c) => (
                <option key={c.userId} value={c.userId}>
                  {c.name}
                  {c.agreed ? "" : " (has not agreed to be shown)"}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" disabled={isPending} className="rounded-full">
            {isPending ? "Saving…" : "Save author"}
          </Button>
        </form>
      ) : (
        <p className="mt-4 text-sm">
          {current ? current.name : "Nobody is named yet."} The studio&apos;s owner or an admin
          chooses.
        </p>
      )}
    </div>
  );
}
