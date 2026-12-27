/**
 * Upload constraints for learner submissions and creator resources.
 * Pure data + mapping helpers so they are unit-testable without storage/db.
 *
 * The storage API can't bind an upload address to a type or a size, so the buckets have limits of their own
 * (docs/deployment/01-deployment-runbook.md, step 7 of "Supabase"). `tests/unit/upload-validation.test.ts` holds the two
 * together.
 */

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const IMAGE_MIMES = ["image/png", "image/jpeg", "image/webp"];
const ARCHIVE_MIMES = ["application/zip", "application/x-zip-compressed"];
const TEXT_MIMES = ["text/plain", "text/markdown", "text/csv"];
/** Data & notebook deliverables — the artefact itself for data/ML capstones. */
const DATA_MIMES = ["application/json", "application/x-ipynb+json", "application/sql"];
/**
 * Design deliverables. Several of these have no registered IANA type, so the
 * tokens below are ours and are matched by extension (see MIME_BY_EXT). That is
 * fine because the MIME is client-asserted either way — the real protections
 * are the size cap, the private bucket, and short-lived signed reads. Nothing
 * uploaded is ever executed or served from an origin we trust.
 */
const DESIGN_MIMES = [
  "image/vnd.adobe.photoshop",
  "application/illustrator",
  "application/x-figma",
  "application/x-sketch",
];
const OFFICE_MIMES = [
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];

/**
 * Learner submissions (assignments and project steps): PDF, images,
 * archives, Office documents and plain text.
 *
 * Office formats belong here, not just on the creator side. A design, business
 * or data capstone is routinely delivered as a .pptx or .xlsx, and rejecting
 * those forced learners to zip their work or find a file host — while creators
 * could attach the very same formats to a RESOURCE lesson.
 */
export const SUBMISSION_MIME_ALLOWLIST = [
  "application/pdf",
  ...IMAGE_MIMES,
  ...ARCHIVE_MIMES,
  ...OFFICE_MIMES,
  ...TEXT_MIMES,
  ...DATA_MIMES,
  ...DESIGN_MIMES,
] as const;

/** Creator RESOURCE lessons: everything a learner may submit, plus GIF. */
export const RESOURCE_MIME_ALLOWLIST = [
  ...SUBMISSION_MIME_ALLOWLIST,
  "image/gif",
] as const;

/**
 * The picture of a course or a project, in the bucket anyone can read. Only types that the picture of a shared link can
 * show too, and small, because the catalogue loads up to 48 of them.
 */
export const PICTURE_MIME_ALLOWLIST = ["image/jpeg", "image/png"] as const;
export const MAX_PICTURE_BYTES = 2 * 1024 * 1024;
export const MAX_PICTURE_ALT = 200;

export type UploadMediaKind = "IMAGE" | "DOCUMENT" | "ARCHIVE";

export function mediaKindForMime(mime: string): UploadMediaKind {
  if (mime.startsWith("image/")) return "IMAGE";
  if (ARCHIVE_MIMES.includes(mime as (typeof ARCHIVE_MIMES)[number])) return "ARCHIVE";
  return "DOCUMENT";
}

/**
 * Extension → MIME, for the file picker. Browsers omit `File.type` for some
 * Office and text files, so the client falls back to the extension; the server
 * still validates the MIME against the allowlist above, which is the real gate.
 */
export const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  ipynb: "application/x-ipynb+json",
  sql: "application/sql",
  psd: "image/vnd.adobe.photoshop",
  ai: "application/illustrator",
  fig: "application/x-figma",
  sketch: "application/x-sketch",
};

/** `accept` attribute for learner submission pickers. Derived, never hand-listed. */
export const SUBMISSION_ACCEPT_ATTR = Object.entries(MIME_BY_EXT)
  .filter(([, mime]) => (SUBMISSION_MIME_ALLOWLIST as readonly string[]).includes(mime))
  .map(([ext]) => `.${ext}`)
  .join(",");

/**
 * Best-effort MIME for a picked file: the browser's type, else the extension.
 *
 * `application/octet-stream` is treated as "the browser doesn't know" rather
 * than as an answer — it's what Chrome reports for .fig, .sketch and friends,
 * and taking it literally would reject exactly the design files we just allowed.
 */
export function mimeForFilename(filename: string, browserType?: string): string {
  if (browserType && browserType !== "application/octet-stream") return browserType;
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? "";
}

export const MAX_SUBMISSION_FILES = 5;

/** The only types a browser may show in place; everything else is sent as a download. */
const INLINE_MIMES = ["application/pdf", ...IMAGE_MIMES, "image/gif"];

export function isInlineSafe(mime: string): boolean {
  return INLINE_MIMES.includes(mime);
}

/**
 * The last segment of an object's storage path: a plain ASCII name with no separators and
 * no leading dot, whatever the uploader called the file. The extension is kept.
 */
export function objectNameFor(filename: string): string {
  const base = filename.split(/[/\\]/).pop() ?? "";
  const clean = (part: string) =>
    part
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const dot = base.lastIndexOf(".");
  const stem = clean(dot > 0 ? base.slice(0, dot) : base).slice(0, 80) || "file";
  const ext = dot > 0 ? clean(base.slice(dot + 1)).slice(0, 10) : "";
  return ext ? `${stem}.${ext}` : stem;
}

/** The name people see and download: any script, without hidden characters or separators. */
export function displayFilename(filename: string): string {
  const name = filename
    .replace(/(?![\u200C\u200D])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")
    .replace(/[/\\]/g, "_")
    .trim();
  return name || "file";
}

/** `text/plain;charset=UTF-8` and `text/plain` are the same type. */
export function sameMediaType(a: string, b: string): boolean {
  const essence = (mime: string) => mime.split(";")[0]!.trim().toLowerCase();
  return essence(a) === essence(b);
}
