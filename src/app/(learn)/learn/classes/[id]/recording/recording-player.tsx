"use client";

import { refreshClassRecording } from "@/actions/recordings";
import { VideoPlayer } from "@/components/video/video-player";
import type { Playback } from "@/lib/video/playback";

export function RecordingPlayer({
  liveSessionId,
  playback,
}: {
  liveSessionId: string;
  playback: Exclude<Playback, { kind: "none" }>;
}) {
  return (
    <VideoPlayer
      playback={playback}
      renew={async () => (await refreshClassRecording({ liveSessionId }))?.data ?? null}
    />
  );
}
