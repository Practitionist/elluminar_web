"use client";

import Link from "next/link";
import { useAction } from "next-safe-action/hooks";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import {
  cancelClassRecording,
  checkClassRecording,
  confirmClassRecording,
  removeClassRecording,
  setClassRecorded,
  startClassRecording,
} from "@/actions/recordings";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";
import { UploadBox } from "@/components/video/upload-box";
import { useVideoUploads, type SavedUpload } from "@/components/video/use-video-uploads";
import type { NotAgreed } from "@/lib/learning/class-recording";

/** Before a class: whether it is recorded. */
export function RecordClassButton({
  tenantSlug,
  liveSessionId,
  recorded,
}: {
  tenantSlug: string;
  liveSessionId: string;
  recorded: boolean;
}) {
  const { execute, isPending } = useAction(setClassRecorded, {
    onSuccess: () => toast.success("Saved. Students have been told."),
    onError: showActionError,
  });
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={isPending}
      onClick={() => execute({ tenantSlug, liveSessionId, recorded: !recorded })}
    >
      {recorded ? "Don't record it" : "Record this class"}
    </Button>
  );
}

/** After a recorded class: who did not agree, and the recording. */
export function RecordingPanel({
  tenantSlug,
  liveSessionId,
  hasRecording,
  isShown,
  keptUntil,
  notAgreed,
  seenNo,
  upload,
}: {
  tenantSlug: string;
  liveSessionId: string;
  hasRecording: boolean;
  isShown: boolean;
  keptUntil: string;
  notAgreed: NotAgreed[];
  /** When the newest "no" on this page was said. */
  seenNo: string | null;
  upload: SavedUpload | null;
}) {
  // A new "no" asks for a new check.
  const [checkedFor, setCheckedFor] = useState<string | null>();
  const checked = checkedFor === seenNo;
  const actions = useMemo(
    () => ({
      start: (id: string, file: { sizeBytes: number; durationSec: number | null }) =>
        startClassRecording({ tenantSlug, liveSessionId: id, file, checked: true, seenNo }),
      check: (id: string) => checkClassRecording({ tenantSlug, liveSessionId: id }),
      cancel: (id: string) => cancelClassRecording({ tenantSlug, liveSessionId: id }),
    }),
    [tenantSlug, seenNo],
  );
  const uploads = useVideoUploads(actions, { [liveSessionId]: upload });
  const confirm = useAction(confirmClassRecording, {
    onSuccess: () => toast.success("Students can watch the recording again."),
    onError: showActionError,
  });
  const remove = useAction(removeClassRecording, {
    onSuccess: () => toast.success("Recording removed"),
    onError: showActionError,
  });
  const busy = uploads.stateOf(liveSessionId) !== null;

  return (
    <div className="w-full space-y-3 rounded-lg border border-border p-3">
      <p className="font-semibold">
        {!hasRecording
          ? "Recording of this class"
          : isShown
            ? `Students of this cohort can watch the recording until ${keptUntil}.`
            : "The recording is hidden from students: someone took back their agreement after you checked it."}
      </p>
      {notAgreed.length > 0 ? (
        <div className="text-sm">
          <p>These people did not agree to be recorded. Cut out every part where one of them can be seen or heard, or where their name or messages can be read:</p>
          <ul className="mt-1 list-disc pl-5">
            {notAgreed.map((person, i) => (
              <li key={i}>
                {person.name}
                {person.answer === "none" ? " (did not answer, probably did not join)" : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm">Everyone in this cohort agreed to be recorded.</p>
      )}
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={checked}
          onChange={(e) => setCheckedFor(e.target.checked ? seenNo : undefined)}
        />
        <span>I watched the whole recording. Nobody who did not agree can be seen, heard or read in it.</span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {hasRecording ? (
          <Button
            render={<Link href={`/learn/classes/${liveSessionId}/recording`} target="_blank" />}
            nativeButton={false}
            variant="outline"
            size="sm"
          >
            Watch
          </Button>
        ) : null}
        {hasRecording && !isShown ? (
          <Button
            size="sm"
            disabled={!checked || confirm.isPending}
            onClick={() => confirm.execute({ tenantSlug, liveSessionId, checked: true, seenNo })}
          >
            Show it again
          </Button>
        ) : null}
        {hasRecording ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={remove.isPending}
            onClick={() => {
              if (window.confirm("Delete this recording? This can't be undone.")) {
                remove.execute({ tenantSlug, liveSessionId });
              }
            }}
          >
            Delete
          </Button>
        ) : null}
      </div>
      {checked || busy ? (
        <UploadBox targetId={liveSessionId} uploads={uploads} hasVideo={false} />
      ) : null}
      {hasRecording && checked && !busy ? (
        <p className="text-xs text-muted-foreground">
          Uploading a new file deletes the present recording at once.
        </p>
      ) : null}
    </div>
  );
}
