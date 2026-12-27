"use client";

import { useAction } from "next-safe-action/hooks";

import { answerClassRecording } from "@/actions/recordings";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";

/** Both answers lead into the class. */
export function RecordingAnswer({ liveSessionId }: { liveSessionId: string }) {
  const { execute, isPending, hasSucceeded } = useAction(answerClassRecording, {
    // The page then sends them on to the meeting.
    onSuccess: () => window.location.reload(),
    onError: showActionError,
  });
  const waiting = isPending || hasSucceeded;
  return (
    <div className="flex flex-wrap gap-2">
      <Button disabled={waiting} onClick={() => execute({ liveSessionId, agree: true })}>
        I agree, join the class
      </Button>
      <Button
        variant="outline"
        disabled={waiting}
        onClick={() => execute({ liveSessionId, agree: false })}
      >
        I don&apos;t agree, join anyway
      </Button>
    </div>
  );
}
