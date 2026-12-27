import type { VideoFailure } from "@/generated/prisma/enums";

/**
 * What the app needs from a video host. Only `src/lib/video/cloudflare-stream.ts` knows a vendor; replacing the host
 * means another file that implements this, a value in `VideoProvider`, and its addresses in `next.config.ts`.
 */
export interface VideoHost {
  /** Stored with each video, so a video is always asked for where it is. */
  readonly provider: "CLOUDFLARE_STREAM";

  /**
   * An address the browser sends one file to with the open tus protocol, which can resume. The video is private from the
   * start. `reference` is our own id; no name of a file or person goes to the host.
   */
  createUpload(input: {
    reference: string;
    sizeBytes: number;
    maxDurationSec: number;
    expiresAt: Date;
  }): Promise<{ videoRef: string; uploadUrl: string }>;

  /** What the host holds now, or null when it has no such video. */
  fetchVideo(videoRef: string): Promise<HostedVideo | null>;

  /** Repeating it is safe: a video that is already gone counts as deleted. */
  deleteVideo(videoRef: string): Promise<void>;

  /** Addresses that work until `expiresAt` and for this video only. No call to the host. */
  signPlayback(videoRef: string, expiresAt: Date): SignedPlayback;

  /** The video an event is about, or null when the request was not signed by the host. */
  readEvent(rawBody: string, headers: Headers, now?: Date): HostEvent | null;

  /** Whether events can be verified, so that an unset secret is told apart from a forged request. */
  canReadEvents(): boolean;

  listCaptions(videoRef: string): Promise<VideoCaption[]>;
  uploadCaptions(videoRef: string, language: string, vtt: string): Promise<void>;
  /** From the speech in the video. Takes a while: `listCaptions` says when it is done. */
  generateCaptions(videoRef: string, language: string): Promise<void>;
  deleteCaptions(videoRef: string, language: string): Promise<void>;

  /** Minutes watched of all videos on days from `from` up to and without `until` (UTC). An estimate. */
  minutesWatched(from: Date, until: Date): Promise<number>;
}

export type HostedVideo = {
  state: "waiting" | "processing" | "ready" | "failed";
  /** Playable only with a signed address. */
  isPrivate: boolean;
  durationSec: number | null;
  sizeBytes: number | null;
  failure: VideoFailure | null;
};

export type SignedPlayback = { hlsUrl: string; posterUrl: string };

export type HostEvent = { videoRef: string | null };

export type VideoCaption = {
  language: string;
  label: string;
  generated: boolean;
  state: "ready" | "in-progress" | "failed";
};

/** The host answered no. `isFull`: the account has no room for more video. */
export class VideoHostError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly isFull = false,
  ) {
    super(message);
    this.name = "VideoHostError";
  }
}
