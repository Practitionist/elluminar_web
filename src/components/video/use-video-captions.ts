"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

type Track = { language: string; label: string };

/** The player sets up new tracks for a moment. What changes in that time is not a choice of the person. */
const SETTLING_MS = 1_000;

/**
 * The captions of a video as the browser lists them, off until somebody turns them on. The choice stays when the player
 * gets a new address, and follows the captions button of the browser's own controls.
 */
export function useVideoCaptions(video: RefObject<HTMLVideoElement | null>) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [shown, setShown] = useState<string | null>(null);
  const chosen = useRef<string | null>(null);
  const apply = useRef(() => {});

  useEffect(() => {
    const list = video.current?.textTracks;
    if (!list) return;
    const captions = () => [...list].filter((t) => t.kind === "subtitles" || t.kind === "captions");

    let settledAt = 0;
    // The host may mark a language as the usual one; what this person chose counts.
    const applyChoice = () => {
      for (const track of captions()) {
        const mode = track.language === chosen.current ? "showing" : "disabled";
        if (track.mode !== mode) track.mode = mode;
      }
    };
    apply.current = applyChoice;
    const onListChange = () => {
      settledAt = Date.now() + SETTLING_MS;
      applyChoice();
      const byLanguage = new Map(
        captions().map((t) => [t.language, { language: t.language, label: t.label || t.language }]),
      );
      setTracks([...byLanguage.values()]);
      setShown(chosen.current);
    };
    const onChoice = () => {
      if (Date.now() < settledAt) return applyChoice();
      const now = captions().find((t) => t.mode === "showing")?.language ?? null;
      chosen.current = now;
      setShown(now);
    };
    list.addEventListener("addtrack", onListChange);
    list.addEventListener("removetrack", onListChange);
    list.addEventListener("change", onChoice);
    return () => {
      list.removeEventListener("addtrack", onListChange);
      list.removeEventListener("removetrack", onListChange);
      list.removeEventListener("change", onChoice);
    };
  }, [video]);

  function show(language: string | null) {
    chosen.current = language;
    setShown(language);
    apply.current();
  }

  return { tracks, shown, show };
}
