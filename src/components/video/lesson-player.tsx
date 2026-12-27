"use client";

import { refreshLessonVideo } from "@/actions/video";
import { VideoPlayer } from "@/components/video/video-player";
import type { Playback } from "@/lib/video/playback";

/** The video of a lesson for anyone who may watch it, without saving progress. */
export function LessonPlayer({
  lessonId,
  playback,
}: {
  lessonId: string;
  playback: Exclude<Playback, { kind: "none" }>;
}) {
  return (
    <VideoPlayer
      playback={playback}
      renew={async () => (await refreshLessonVideo({ lessonId }))?.data ?? null}
    />
  );
}
