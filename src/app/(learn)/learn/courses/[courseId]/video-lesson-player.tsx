"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useRef } from "react";

import { markLessonProgress } from "@/actions/learning";
import { refreshLessonVideo } from "@/actions/video";
import { VideoPlayer } from "@/components/video/video-player";
import type { Playback } from "@/lib/video/playback";

const SAVE_EVERY_SEC = 15;

export function VideoLessonPlayer({
  courseId,
  lessonId,
  playback,
  resumeAt,
}: {
  courseId: string;
  lessonId: string;
  playback: Playback;
  resumeAt: number;
}) {
  const router = useRouter();
  const lastSaved = useRef(resumeAt);

  const { execute } = useAction(markLessonProgress, {
    onSuccess: ({ input }) => {
      if ((input as { status?: string }).status === "COMPLETED") router.refresh();
    },
  });

  if (playback.kind === "none") {
    return (
      <div className="rounded-2xl border border-border bg-card px-6 py-16 text-center text-sm text-muted-foreground">
        This video isn&apos;t available yet. Please come back later.
      </div>
    );
  }

  return (
    <VideoPlayer
      playback={playback}
      renew={async () => (await refreshLessonVideo({ lessonId }))?.data ?? null}
      startAt={resumeAt}
      onPosition={(seconds) => {
        // Also after going back, so the place is right when they return.
        if (Math.abs(seconds - lastSaved.current) < SAVE_EVERY_SEC) return;
        lastSaved.current = seconds;
        execute({
          courseId,
          lessonId,
          status: "IN_PROGRESS",
          secondsWatched: seconds,
          lastPositionSec: seconds,
        });
      }}
      onEnded={(durationSec) =>
        execute({
          courseId,
          lessonId,
          status: "COMPLETED",
          secondsWatched: durationSec,
          lastPositionSec: 0,
        })
      }
    />
  );
}
