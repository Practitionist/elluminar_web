"use client";

import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { VideoUploads } from "@/components/video/use-video-uploads";

/** Choosing, sending and following one video. `hasVideo`: there is one already, which stays until the new one is ready. */
export function UploadBox({
  targetId,
  uploads,
  hasVideo,
}: {
  targetId: string;
  uploads: VideoUploads;
  hasVideo: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const state = uploads.stateOf(targetId);
  const choose = (label: string) => (
    <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
      {label}
    </Button>
  );
  const cancel = (
    <Button type="button" variant="ghost" size="sm" onClick={() => void uploads.cancel(targetId)}>
      Cancel upload
    </Button>
  );

  return (
    <div className="space-y-2">
      <input
        ref={input}
        type="file"
        accept="video/*,.mkv"
        aria-label="Video file"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void uploads.send(targetId, file);
        }}
      />
      {state?.phase === "sending" || state?.phase === "paused" ? (
        <>
          <Progress value={state.percent} aria-label="Upload" />
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="tabular-nums" role="status">
              {state.phase === "paused" ? "Paused at" : "Uploading,"} {state.percent}%
            </span>
            {state.phase === "paused" ? (
              <Button type="button" variant="outline" size="sm" onClick={() => uploads.resume(targetId)}>
                Continue
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={() => void uploads.pause(targetId)}>
                Pause
              </Button>
            )}
            {cancel}
          </div>
          <p className="text-xs text-muted-foreground">
            You can close this window and keep working on this page. Keep the page itself open.
          </p>
        </>
      ) : state?.phase === "starting" ? (
        <p role="status" className="text-sm text-muted-foreground">
          Checking the file…
        </p>
      ) : state?.phase === "preparing" ? (
        <>
          <p role="status" className="text-sm">
            The video is uploaded and is being prepared. This can take some minutes.
            {hasVideo ? " Students see the present video until then." : ""} You can leave this page.
          </p>
          {cancel}
        </>
      ) : state?.phase === "unfinished" ? (
        <>
          <p className="text-sm">
            {state.error ??
              "This upload isn't finished. Choose the same file again within a day of the start to continue where it stopped."}
          </p>
          <div className="flex flex-wrap gap-2">
            {choose("Choose the file")}
            {cancel}
          </div>
        </>
      ) : (
        <>
          {state?.phase === "failed" ? (
            <p role="alert" className="text-sm text-destructive">
              {state.error}
            </p>
          ) : null}
          {choose(hasVideo ? "Replace the video" : "Upload a video")}
          <p className="text-xs text-muted-foreground">
            MP4 works best. Up to 10 GB and 4 hours.
          </p>
        </>
      )}
    </div>
  );
}
