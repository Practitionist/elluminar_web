"use client";

import type HlsPlayer from "hls.js";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useVideoCaptions } from "@/components/video/use-video-captions";
import type { Playback } from "@/lib/video/playback";

/** New addresses are asked for this long before the old ones end. */
const RENEW_BEFORE_MS = 2 * 60_000;
/** The browser fires a longer timer at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

const FRAME = "aspect-video w-full rounded-2xl border border-border bg-black";

/**
 * Plays a pasted link or an uploaded video in the browser's own player. The addresses of an uploaded video end after some
 * hours: new ones are fetched while it plays, or when somebody presses play again, and it goes on where it was.
 *
 * Give it a `key` that changes with the video: a page that renders again brings new addresses, which must not restart it.
 */
export function VideoPlayer({
  playback: first,
  renew,
  startAt = 0,
  onPosition,
  onEnded,
}: {
  playback: Exclude<Playback, { kind: "none" }>;
  /** Checks the access again. Null when it has ended or the server can't be reached. */
  renew: () => Promise<Playback | null>;
  startAt?: number;
  onPosition?: (seconds: number) => void;
  onEnded?: (durationSec: number) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [playback, setPlayback] = useState(first);
  const [problem, setProblem] = useState(false);
  /** Where a new address goes on, and whether it was playing. */
  const goOn = useRef({ at: startAt, play: false });
  const captions = useVideoCaptions(video);

  const call = useRef({ renew, onPosition, onEnded });
  useEffect(() => {
    call.current = { renew, onPosition, onEnded };
  });

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let closed = false;
    let renewing = false;
    let hls: HlsPlayer | undefined;
    let begun = false;
    const { at, play } = goOn.current;
    const endsAt = playback.kind === "hosted" ? Date.parse(playback.expiresAt) : Infinity;

    async function fetchNew(playAfter: boolean) {
      if (renewing || closed || !element) return;
      renewing = true;
      goOn.current = { at: element.currentTime || goOn.current.at, play: playAfter };
      const next = await call.current.renew().catch(() => null);
      if (closed) return;
      renewing = false;
      if (next && next.kind !== "none") setPlayback(next);
      else setProblem(true);
    }

    const onLoaded = () => {
      if (at > 0) element.currentTime = at;
      if (play) void element.play().catch(() => undefined);
    };
    const onTime = () => call.current.onPosition?.(Math.floor(element.currentTime));
    const onEnd = () => call.current.onEnded?.(Math.floor(element.duration || 0));
    // After a long pause, or a computer that slept, the addresses may have ended.
    const onPlay = () => {
      if (Date.now() > endsAt - RENEW_BEFORE_MS) void fetchNew(true);
      else begin();
    };
    // Nothing is loaded before somebody plays it, because the host counts what is loaded as watched.
    const begin = () => {
      if (!hls || begun) return;
      begun = true;
      hls.startLoad(at > 0 ? at : -1);
    };
    const onError = () => {
      if (Date.now() > endsAt - RENEW_BEFORE_MS) void fetchNew(!element.paused);
      else setProblem(true);
    };
    element.addEventListener("loadedmetadata", onLoaded, { once: true });
    element.addEventListener("timeupdate", onTime);
    element.addEventListener("ended", onEnd);
    element.addEventListener("play", onPlay);
    element.addEventListener("error", onError);

    if (playback.kind === "link") {
      element.src = playback.url;
    } else {
      const { hlsUrl } = playback;
      void import("hls.js").then(({ default: Hls }) => {
        if (closed) return;
        if (!Hls.isSupported()) {
          // Browsers without it, such as Safari on an older iPhone, play this format by themselves.
          element.src = hlsUrl;
          return;
        }
        hls = new Hls({ autoStartLoad: false });
        hls.on(Hls.Events.ERROR, (_event, error) => {
          if (!error.fatal) return;
          if (error.type === Hls.ErrorTypes.MEDIA_ERROR) hls?.recoverMediaError();
          else onError();
        });
        hls.loadSource(hlsUrl);
        hls.attachMedia(element);
        if (play || !element.paused) begin();
      }, onError);
    }

    const timer = Number.isFinite(endsAt)
      ? setTimeout(
          () => {
            if (!element.paused) void fetchNew(true);
          },
          Math.min(Math.max(0, endsAt - RENEW_BEFORE_MS - Date.now()), LONGEST_TIMER_MS),
        )
      : undefined;

    return () => {
      closed = true;
      clearTimeout(timer);
      element.removeEventListener("loadedmetadata", onLoaded);
      element.removeEventListener("timeupdate", onTime);
      element.removeEventListener("ended", onEnd);
      element.removeEventListener("play", onPlay);
      element.removeEventListener("error", onError);
      hls?.destroy();
    };
  }, [playback]);

  return (
    <div className="space-y-2">
      <video
        ref={video}
        controls
        controlsList="nodownload"
        playsInline
        preload="metadata"
        poster={playback.kind === "hosted" ? playback.posterUrl : undefined}
        className={FRAME}
      />
      {captions.tracks.length > 0 ? (
        <label className="flex items-center gap-2 text-sm">
          <span className="font-semibold">Captions</span>
          <select
            className="rounded-lg border border-border bg-background px-2 py-1"
            value={captions.shown ?? ""}
            onChange={(e) => captions.show(e.target.value || null)}
          >
            <option value="">Off</option>
            {captions.tracks.map((track) => (
              <option key={track.language} value={track.language}>
                {track.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {problem ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <span>The video can&apos;t be played at the moment.</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={async () => {
              goOn.current = { at: video.current?.currentTime || goOn.current.at, play: true };
              const next = await renew().catch(() => null);
              if (!next || next.kind === "none") return;
              setProblem(false);
              setPlayback(next);
            }}
          >
            Try again
          </Button>
        </div>
      ) : null}
    </div>
  );
}
