"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import type { VideoFailure, VideoStatus } from "@/generated/prisma/enums";
import { UPLOAD_CHUNK_BYTES, VIDEO_FAILURE_TEXT, videoFileProblem } from "@/lib/video/limits";
import { forgetUpload, rememberUpload, rememberedUpload } from "@/lib/video/resume";

type Answer<T> = { data?: T; serverError?: string; validationErrors?: unknown } | undefined;

/** The actions behind one kind of place a video goes to: a lesson, or a class. */
export type VideoUploadActions = {
  start: (
    targetId: string,
    file: { sizeBytes: number; durationSec: number | null },
  ) => Promise<Answer<{ videoId: string; uploadUrl: string }>>;
  check: (targetId: string) => Promise<Answer<{ status: VideoStatus | null; failure: VideoFailure | null }>>;
  cancel: (targetId: string) => Promise<Answer<unknown>>;
};

export type UploadState = {
  /** `unfinished`: started earlier or elsewhere; the same file continues it. */
  phase: "starting" | "sending" | "paused" | "unfinished" | "preparing" | "failed";
  percent: number;
  error?: string;
};

/** What the server knows about an upload when the page loads. */
export type SavedUpload = { id: string; status: VideoStatus; failure: VideoFailure | null };

const CHECK_EVERY_MS = 10_000;
const RETRY_DELAYS_MS = [0, 3_000, 5_000, 10_000, 20_000];

function savedState(saved: SavedUpload): UploadState {
  if (saved.status === "FAILED") {
    return { phase: "failed", percent: 0, error: VIDEO_FAILURE_TEXT[saved.failure ?? "UNKNOWN"] };
  }
  return { phase: saved.status === "PROCESSING" ? "preparing" : "unfinished", percent: 0 };
}

/** The length of a video as the browser reads it, or null when it can't. */
function readDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = (seconds: number | null) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(seconds);
    };
    const timer = setTimeout(() => done(null), 5_000);
    video.preload = "metadata";
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : null);
    video.onerror = () => done(null);
    video.src = url;
  });
}

function problemOf(answer: Answer<unknown>, fallback: string): string {
  return answer?.serverError ?? fallback;
}

/**
 * Sends videos from this page to the host and follows them until they are ready. It lives above the dialogs, so closing
 * one doesn't stop its upload; leaving the page does, and the same file continues it later.
 */
export function useVideoUploads(
  actions: VideoUploadActions,
  saved: Record<string, SavedUpload | null>,
) {
  // What happened on this page. Anything else is as the server said.
  const [here, setHere] = useState<Record<string, UploadState | null>>({});
  const running = useRef(new Map<string, { start: () => void; abort: () => Promise<void> }>());
  /** The uploads started on this page, which are newer than what the server said when it loaded. */
  const started = useRef(new Map<string, string>());

  const set = useCallback((targetId: string, state: UploadState | null) => {
    setHere((all) => ({ ...all, [targetId]: state }));
  }, []);

  const stateOf = (targetId: string): UploadState | null => {
    if (targetId in here) return here[targetId]!;
    const known = saved[targetId];
    return known ? savedState(known) : null;
  };

  async function send(targetId: string, file: File) {
    set(targetId, { phase: "starting", percent: 0 });
    const durationSec = await readDuration(file);
    const problem = videoFileProblem({ size: file.size, durationSec });
    if (problem) {
      set(targetId, null);
      toast.error(problem);
      return;
    }
    const videoId = started.current.get(targetId) ?? saved[targetId]?.id ?? null;
    let upload = rememberedUpload(localStorage, targetId, videoId, file);
    if (!upload) {
      const answer = await actions
        .start(targetId, { sizeBytes: file.size, durationSec })
        .catch(() => undefined);
      if (!answer?.data) {
        const error = problemOf(answer, "The upload couldn't be started. Please try again.");
        set(targetId, { phase: "failed", percent: 0, error });
        return;
      }
      upload = answer.data;
      started.current.set(targetId, upload.videoId);
      rememberUpload(localStorage, targetId, upload, file);
    }

    const { Upload } = await import("tus-js-client");
    const sender = new Upload(file, {
      uploadUrl: upload.uploadUrl,
      uploadSize: file.size,
      chunkSize: UPLOAD_CHUNK_BYTES,
      retryDelays: RETRY_DELAYS_MS,
      storeFingerprintForResuming: false,
      onProgress: (sent, total) =>
        set(targetId, { phase: "sending", percent: Math.floor((sent / total) * 100) }),
      onError: () => {
        running.current.delete(targetId);
        set(targetId, {
          phase: "unfinished",
          percent: 0,
          error: "The connection was lost. Choose the same file again to continue where it stopped.",
        });
      },
      onSuccess: () => {
        running.current.delete(targetId);
        forgetUpload(localStorage, targetId);
        set(targetId, { phase: "preparing", percent: 100 });
      },
    });
    running.current.set(targetId, { start: () => sender.start(), abort: () => sender.abort() });
    set(targetId, { phase: "sending", percent: 0 });
    sender.start();
  }

  async function pause(targetId: string) {
    await running.current.get(targetId)?.abort();
    setHere((all) => ({
      ...all,
      [targetId]: { phase: "paused", percent: all[targetId]?.percent ?? 0 },
    }));
  }

  function resume(targetId: string) {
    setHere((all) => ({
      ...all,
      [targetId]: { phase: "sending", percent: all[targetId]?.percent ?? 0 },
    }));
    running.current.get(targetId)?.start();
  }

  async function cancel(targetId: string) {
    await running.current.get(targetId)?.abort();
    running.current.delete(targetId);
    const cancelled = await actions.cancel(targetId).catch(() => undefined);
    if (!cancelled || cancelled.serverError) {
      // Still there on the server, so it stays on the screen.
      set(targetId, { phase: "unfinished", percent: 0 });
      toast.error(problemOf(cancelled, "The upload couldn't be cancelled. Please try again."));
      return;
    }
    forgetUpload(localStorage, targetId);
    set(targetId, null);
  }

  // One question every ten seconds, whatever the number of videos, each in its turn.
  const preparing = [...new Set([...Object.keys(saved), ...Object.keys(here)])]
    .filter((id) => stateOf(id)?.phase === "preparing")
    .join(" ");
  const { check } = actions;
  useEffect(() => {
    if (!preparing) return;
    const ids = preparing.split(" ");
    let turn = 0;
    const timer = setInterval(async () => {
      const id = ids[turn++ % ids.length]!;
      const answer = await check(id).catch(() => undefined);
      if (!answer?.data) return;
      const { status, failure } = answer.data;
      if (status === null) {
        set(id, null);
        toast.success("The video is ready.");
      } else if (status === "FAILED") {
        set(id, { phase: "failed", percent: 0, error: VIDEO_FAILURE_TEXT[failure ?? "UNKNOWN"] });
      }
    }, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [preparing, check, set]);

  // Leaving stops what is being sent.
  const sending = Object.values(here).some((s) => s?.phase === "sending" || s?.phase === "starting");
  useEffect(() => {
    if (!sending) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [sending]);
  useEffect(() => {
    const uploads = running.current;
    return () => {
      for (const upload of uploads.values()) void upload.abort();
    };
  }, []);

  return { stateOf, send, pause, resume, cancel };
}

export type VideoUploads = ReturnType<typeof useVideoUploads>;
