/** Limits and words shared by the form and the server. No server code here. */

/** The largest file, 10 GB, and the longest video, 4 hours. */
export const MAX_VIDEO_BYTES = 10 * 1024 ** 3;
export const MAX_VIDEO_SEC = 4 * 3600;

/** Added to the length the browser reads, because containers and hosts round differently. */
const LENGTH_MARGIN_SEC = 60;

/** An upload can be continued for this long. After that it is removed. */
export const UPLOAD_LIFETIME_MS = 24 * 3_600_000;

/** Sent at a time: a multiple of 256 KiB and above the 5 MiB the host asks for. A broken connection repeats one piece. */
export const UPLOAD_CHUNK_BYTES = 16 * 1024 * 1024;

/**
 * The longest the uploaded video may turn out to be. The browser's reading is only a claim: the host refuses a longer
 * video. When the browser could not read it, the most a video may have is set aside until the host has measured it.
 */
export function reservedSeconds(claimedSec: number | null): number {
  if (claimedSec === null || !Number.isFinite(claimedSec) || claimedSec <= 0) return MAX_VIDEO_SEC;
  return Math.min(Math.ceil(claimedSec) + LENGTH_MARGIN_SEC, MAX_VIDEO_SEC);
}

export function videoFileProblem(file: { size: number; durationSec: number | null }): string | null {
  if (file.size <= 0) return "This file is empty.";
  if (file.size > MAX_VIDEO_BYTES) return "This file is larger than 10 GB. Export it smaller, or split it.";
  if (file.durationSec !== null && file.durationSec > MAX_VIDEO_SEC) {
    return "This video is longer than 4 hours. Split it into shorter ones.";
  }
  return null;
}

export const VIDEO_FAILURE_TEXT = {
  NOT_A_VIDEO: "This file is not a video. Upload an MP4 file.",
  TOO_LONG: "The video is longer than allowed. Split it into shorter ones.",
  DAMAGED: "The file is damaged. Export the video again and upload the new file.",
  MISSING: "The upload was lost. Please upload the video again.",
  UNKNOWN: "The video could not be prepared. Export it as an MP4 file and try again.",
} as const;

/** Languages a caption file can be added for. The host can write captions by itself from speech in English only of these. */
export const CAPTION_LANGUAGES = {
  en: "English",
  hi: "Hindi",
  bn: "Bengali",
  gu: "Gujarati",
  kn: "Kannada",
  ml: "Malayalam",
  mr: "Marathi",
  pa: "Punjabi",
  ta: "Tamil",
  te: "Telugu",
  ur: "Urdu",
} as const;
export const GENERATED_CAPTION_LANGUAGE = "en";

export const MAX_CAPTION_CHARS = 500_000;

/** A caption file starts with this word, after an optional byte order mark. */
export const isWebVtt = (text: string) => /^\uFEFF?WEBVTT(?:[ \t\r\n]|$)/.test(text);
