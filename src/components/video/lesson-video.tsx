"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { refreshLessonVideo, removeLessonVideo } from "@/actions/video";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";
import { LessonCaptions } from "@/components/video/lesson-captions";
import { UploadBox } from "@/components/video/upload-box";
import type { VideoUploads } from "@/components/video/use-video-uploads";
import { VideoPlayer } from "@/components/video/video-player";
import type { Playback } from "@/lib/video/playback";

/** The uploaded video of one lesson in the course editor. */
export function LessonVideo({
  tenantSlug,
  lessonId,
  uploads,
  hasUploadedVideo,
  hasLink,
}: {
  tenantSlug: string;
  lessonId: string;
  uploads: VideoUploads;
  hasUploadedVideo: boolean;
  hasLink: boolean;
}) {
  const [playback, setPlayback] = useState<Playback | null>(null);
  const watch = useAction(refreshLessonVideo, {
    onSuccess: ({ data }) => {
      if (data?.kind === "none") toast.error("The video can't be played at the moment.");
      else if (data) setPlayback(data);
    },
    onError: showActionError,
  });
  const remove = useAction(removeLessonVideo, {
    onSuccess: () => {
      setPlayback(null);
      toast.success("Video removed");
    },
    onError: showActionError,
  });

  return (
    <div className="space-y-4 rounded-xl border border-border p-3">
      {playback && playback.kind !== "none" && (hasUploadedVideo || hasLink) ? (
        <VideoPlayer
          playback={playback}
          renew={async () => (await refreshLessonVideo({ lessonId }))?.data ?? null}
        />
      ) : null}
      {hasUploadedVideo || hasLink ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">
            {hasUploadedVideo ? "This lesson has an uploaded video." : "This lesson plays a pasted link."}
          </span>
          {playback ? null : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={watch.isPending}
              onClick={() => watch.execute({ lessonId })}
            >
              Watch
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={remove.isPending}
            onClick={() => {
              if (window.confirm("Remove the video from this lesson? An uploaded video is deleted.")) {
                remove.execute({ tenantSlug, lessonId });
              }
            }}
          >
            Remove
          </Button>
        </div>
      ) : null}
      <UploadBox targetId={lessonId} uploads={uploads} hasVideo={hasUploadedVideo || hasLink} />
      {hasUploadedVideo ? <LessonCaptions tenantSlug={tenantSlug} lessonId={lessonId} /> : null}
    </div>
  );
}
