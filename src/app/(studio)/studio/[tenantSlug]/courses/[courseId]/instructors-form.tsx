"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { setCourseInstructors } from "@/actions/course";
import { NamingNote } from "@/components/studio/naming-note";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { NameChoice } from "@/lib/content-names";

export function InstructorsForm({
  tenantSlug,
  courseId,
  canEdit,
  choices,
  current,
}: {
  tenantSlug: string;
  courseId: string;
  canEdit: boolean;
  choices: NameChoice[];
  /** Everyone named now, in order, also someone who has left since. */
  current: Array<{ userId: string; name: string }>;
}) {
  const router = useRouter();
  const onTeam = new Set(choices.map((c) => c.userId));
  const left = current.filter((c) => !onTeam.has(c.userId));
  const [picked, setPicked] = useState(() =>
    current.map((c) => c.userId).filter((id) => onTeam.has(id)),
  );
  const { execute, isPending } = useAction(setCourseInstructors, {
    onSuccess: () => {
      toast.success("Instructors saved");
      router.refresh();
    },
    onError: ({ error }) => {
      // A list when one id is wrong, an object when the whole list is.
      const list = error.validationErrors?.userIds;
      const invalid = list && "_errors" in list ? list._errors?.[0] : undefined;
      toast.error(error.serverError ?? invalid ?? "Save failed");
    },
  });

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <h2 className="text-base font-extrabold">Instructors</h2>
      <NamingNote />
      {canEdit ? (
        <>
          <p className="mt-1 text-sm text-muted-foreground">
            Names appear in the order you tick them. Cohorts of this course show the same people.
          </p>
          <ul className="mt-4 space-y-2">
            {choices.map((c) => {
              const place = picked.indexOf(c.userId);
              return (
                <li key={c.userId}>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={place >= 0}
                      onCheckedChange={(on) =>
                        setPicked((ids) =>
                          on ? [...ids, c.userId] : ids.filter((id) => id !== c.userId),
                        )
                      }
                    />
                    <span className="font-semibold">
                      {place >= 0 ? `${place + 1}. ` : ""}
                      {c.name}
                    </span>
                    {c.agreed ? null : (
                      <span className="text-muted-foreground">Has not agreed to be shown</span>
                    )}
                  </label>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="mt-4 text-sm">
          {current.length > 0 ? current.map((c) => c.name).join(", ") : "Nobody is named yet."} The
          studio&apos;s owner or an admin chooses.
        </p>
      )}
      {canEdit && left.length > 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No longer teaching here, so not shown: {left.map((c) => c.name).join(", ")}. Saving
          takes them off.
        </p>
      ) : null}
      {canEdit ? (
        <Button
          className="mt-4 rounded-full"
          disabled={isPending}
          onClick={() => execute({ tenantSlug, courseId, userIds: picked })}
        >
          {isPending ? "Saving…" : "Save instructors"}
        </Button>
      ) : null}
    </div>
  );
}
