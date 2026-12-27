"use client";

import { useAction } from "next-safe-action/hooks";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  generateLessonCaptions,
  listLessonCaptions,
  removeLessonCaptions,
  uploadLessonCaptions,
} from "@/actions/video";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";
import type { VideoCaption } from "@/lib/video/host";
import {
  CAPTION_LANGUAGES,
  GENERATED_CAPTION_LANGUAGE,
  isWebVtt,
  MAX_CAPTION_CHARS,
} from "@/lib/video/limits";

type Language = keyof typeof CAPTION_LANGUAGES;

const STATE_TEXT: Record<VideoCaption["state"], string> = {
  ready: "",
  "in-progress": "being written, takes some minutes",
  failed: "couldn't be made: remove them and upload a file",
};

/** The captions of a lesson's uploaded video. Students turn them on and off in the player. */
export function LessonCaptions({ tenantSlug, lessonId }: { tenantSlug: string; lessonId: string }) {
  const [captions, setCaptions] = useState<VideoCaption[] | null>(null);
  const [language, setLanguage] = useState<Language>("en");
  const file = useRef<HTMLInputElement>(null);
  const handlers = {
    onSuccess: ({ data }: { data?: { captions: VideoCaption[] } }) => {
      if (data) setCaptions(data.captions);
    },
    onError: showActionError,
  };
  const list = useAction(listLessonCaptions, handlers);
  const upload = useAction(uploadLessonCaptions, handlers);
  const generate = useAction(generateLessonCaptions, handlers);
  const remove = useAction(removeLessonCaptions, handlers);
  const busy = list.isPending || upload.isPending || generate.isPending || remove.isPending;

  const { execute: load } = list;
  useEffect(() => load({ tenantSlug, lessonId }), [load, tenantSlug, lessonId]);

  async function send(chosen: File) {
    const vtt = chosen.size <= MAX_CAPTION_CHARS * 4 ? await chosen.text() : "";
    if (!isWebVtt(vtt) || vtt.length > MAX_CAPTION_CHARS) {
      toast.error("Choose a WebVTT caption file (.vtt).");
      return;
    }
    upload.execute({ tenantSlug, lessonId, language, vtt });
  }

  const hasEnglish = captions?.some((c) => c.language === GENERATED_CAPTION_LANGUAGE);
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">Captions</p>
      {captions === null ? (
        <p className="text-xs text-muted-foreground">
          {list.hasErrored ? "The captions couldn't be loaded." : "Loading…"}
        </p>
      ) : captions.length === 0 ? (
        <p className="text-xs text-muted-foreground">None yet.</p>
      ) : (
        <ul className="space-y-1">
          {captions.map((c) => (
            <li key={c.language} className="flex items-center justify-between gap-2 text-sm">
              <span>
                {CAPTION_LANGUAGES[c.language as Language] ?? c.label}
                {c.generated ? " (automatic)" : ""}
                {STATE_TEXT[c.state] ? (
                  <span className="text-muted-foreground">: {STATE_TEXT[c.state]}</span>
                ) : null}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => remove.execute({ tenantSlug, lessonId, language: c.language })}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Language of the caption file"
          className="rounded-lg border border-border bg-background px-2 py-1 text-sm"
          value={language}
          onChange={(e) => setLanguage(e.target.value as Language)}
        >
          {Object.entries(CAPTION_LANGUAGES).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
        <input
          ref={file}
          type="file"
          accept=".vtt,text/vtt"
          aria-label="Caption file"
          className="sr-only"
          onChange={(e) => {
            const chosen = e.target.files?.[0];
            e.target.value = "";
            if (chosen) void send(chosen);
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => file.current?.click()}
        >
          Upload a .vtt file
        </Button>
        {captions && !hasEnglish ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => generate.execute({ tenantSlug, lessonId })}
          >
            Write English captions automatically
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        Automatic captions work for English speech only, and can contain mistakes. Watch the video
        once with them on.
      </p>
    </div>
  );
}
