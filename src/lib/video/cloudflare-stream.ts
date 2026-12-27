import "server-only";

import { createHmac, createPrivateKey, sign } from "node:crypto";

import { z } from "zod";

import type { VideoFailure } from "@/generated/prisma/enums";
import { constantTimeEqual } from "@/lib/http-guards";
import {
  VideoHostError,
  type HostedVideo,
  type HostEvent,
  type VideoCaption,
  type VideoHost,
} from "@/lib/video/host";

/** Cloudflare Stream (https://developers.cloudflare.com/stream/). The only file that knows its API. */

const API = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 10_000;
/** A signed event older than this is refused, so a copied one can't be sent again later. */
const EVENT_MAX_AGE_SEC = 5 * 60;
/** A token may live 24 hours at most. */
const TOKEN_MAX_SEC = 24 * 3600;

export type CloudflareStreamConfig = {
  accountId: string;
  apiToken: string;
  /** The part after `customer-` in the account's playback addresses. */
  customerCode: string;
  signingKeyId: string;
  /** The `jwk` value that came with the signing key, as it was given: base64. */
  signingKeyJwk: string;
  webhookSecret?: string;
};

const videoSchema = z.object({
  uid: z.string().min(1),
  readyToStream: z.boolean().optional(),
  requireSignedURLs: z.boolean().optional(),
  duration: z.number().nullish(),
  size: z.number().nullish(),
  status: z
    .object({
      state: z.string(),
      errorReasonCode: z.string().nullish(),
      // The documentation of the webhook spells it both ways.
      errReasonCode: z.string().nullish(),
    })
    .optional(),
});

const captionSchema = z.object({
  language: z.string(),
  label: z.string().nullish(),
  generated: z.boolean().nullish(),
  status: z.string().nullish(),
});

const usageSchema = z.object({
  data: z.object({
    viewer: z.object({
      accounts: z.array(
        z.object({
          streamMinutesViewedAdaptiveGroups: z.array(
            z.object({ sum: z.object({ minutesViewed: z.number() }) }),
          ),
        }),
      ),
    }),
  }),
});

const FAILURES: Record<string, VideoFailure> = {
  ERR_NON_VIDEO: "NOT_A_VIDEO",
  ERR_DURATION_EXCEED_CONSTRAINT: "TOO_LONG",
  ERR_MALFORMED_VIDEO: "DAMAGED",
  ERR_DURATION_TOO_SHORT: "DAMAGED",
};

function toHostedVideo(video: z.infer<typeof videoSchema>): HostedVideo {
  const state = video.status?.state;
  const known = (n: number | null | undefined) => (typeof n === "number" && n >= 0 ? n : null);
  const failureCode = video.status?.errorReasonCode || video.status?.errReasonCode || "";
  return {
    state:
      state === "error"
        ? "failed"
        : state === "ready" && video.readyToStream
          ? "ready"
          : state === "pendingupload"
            ? "waiting"
            : "processing",
    isPrivate: video.requireSignedURLs === true,
    durationSec: known(video.duration),
    sizeBytes: known(video.size),
    failure: state === "error" ? (FAILURES[failureCode] ?? "UNKNOWN") : null,
  };
}

const base64 = (value: string) => Buffer.from(value).toString("base64");
const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function cloudflareStream(config: CloudflareStreamConfig): VideoHost {
  const videos = `${API}/accounts/${encodeURIComponent(config.accountId)}/stream`;
  const video = (videoRef: string) => `${videos}/${encodeURIComponent(videoRef)}`;
  const captions = (videoRef: string, language: string) =>
    `${video(videoRef)}/captions/${encodeURIComponent(language)}`;

  async function send(url: string, init: RequestInit = {}): Promise<Response> {
    return fetch(url, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${config.apiToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  async function refused(what: string, response: Response): Promise<VideoHostError> {
    const body = (await response.json().catch(() => null)) as {
      errors?: Array<{ code?: number; message?: string }>;
    } | null;
    const reason = body?.errors?.map((e) => `${e.code ?? ""} ${e.message ?? ""}`.trim()).join("; ");
    // 413: no room left. 429: no room, too many videos at once, or too many requests.
    const isFull =
      response.status === 413 || (response.status === 429 && /storage|quota|capacity/i.test(reason ?? ""));
    return new VideoHostError(
      `Video host: ${what} failed with HTTP ${response.status}${reason ? ` (${reason.slice(0, 200)})` : ""}`,
      response.status,
      isFull,
    );
  }

  async function call<T>(
    what: string,
    schema: z.ZodType<T>,
    url: string,
    init?: RequestInit,
  ): Promise<T> {
    const response = await send(url, init);
    if (!response.ok) throw await refused(what, response);
    const body = (await response.json()) as { result?: unknown };
    return schema.parse(body.result);
  }

  return {
    provider: "CLOUDFLARE_STREAM",

    async createUpload({ reference, sizeBytes, maxDurationSec, expiresAt }) {
      const response = await send(`${videos}?direct_user=true`, {
        method: "POST",
        headers: {
          "Tus-Resumable": "1.0.0",
          "Upload-Length": String(sizeBytes),
          // `requiresignedurls` is a key without a value: the video is private from its first second.
          "Upload-Metadata": [
            `name ${base64(reference)}`,
            "requiresignedurls",
            `maxDurationSeconds ${base64(String(maxDurationSec))}`,
            `expiry ${base64(expiresAt.toISOString().replace(/\.\d+Z$/, "Z"))}`,
          ].join(","),
        },
      });
      if (!response.ok) throw await refused("creating an upload", response);
      const uploadUrl = response.headers.get("location");
      const videoRef = response.headers.get("stream-media-id");
      if (!uploadUrl || !videoRef) {
        throw new VideoHostError("Video host: an upload came without its address", response.status);
      }
      return { videoRef, uploadUrl };
    },

    async fetchVideo(videoRef) {
      const response = await send(video(videoRef));
      if (response.status === 404) return null;
      if (!response.ok) throw await refused("reading a video", response);
      const body = (await response.json()) as { result?: unknown };
      return toHostedVideo(videoSchema.parse(body.result));
    },

    async deleteVideo(videoRef) {
      const response = await send(video(videoRef), { method: "DELETE" });
      if (!response.ok && response.status !== 404) throw await refused("deleting a video", response);
    },

    signPlayback(videoRef, expiresAt) {
      const latest = Math.floor(Date.now() / 1000) + TOKEN_MAX_SEC;
      const head = base64url({ alg: "RS256", kid: config.signingKeyId });
      const claims = base64url({
        sub: videoRef,
        kid: config.signingKeyId,
        exp: Math.min(Math.floor(expiresAt.getTime() / 1000), latest),
      });
      const jwk = JSON.parse(Buffer.from(config.signingKeyJwk, "base64").toString("utf8"));
      const key = createPrivateKey({ key: jwk, format: "jwk" });
      const signature = sign("RSA-SHA256", Buffer.from(`${head}.${claims}`), key).toString("base64url");
      const base = `https://customer-${config.customerCode}.cloudflarestream.com/${head}.${claims}.${signature}`;
      return {
        hlsUrl: `${base}/manifest/video.m3u8`,
        posterUrl: `${base}/thumbnails/thumbnail.jpg?time=2s&height=720&fit=clip`,
      };
    },

    canReadEvents: () => Boolean(config.webhookSecret),

    /** `Webhook-Signature: time=<seconds>,sig1=<HMAC-SHA256 of "<time>.<body>", hex>` */
    readEvent(rawBody, headers, now = new Date()): HostEvent | null {
      if (!config.webhookSecret) return null;
      const parts = new Map(
        (headers.get("webhook-signature") ?? "")
          .split(",")
          .map((part) => part.trim().split("=", 2) as [string, string]),
      );
      const time = parts.get("time") ?? "";
      const signature = parts.get("sig1") ?? "";
      if (!/^\d{1,12}$/.test(time) || !signature) return null;
      if (Math.abs(now.getTime() / 1000 - Number(time)) > EVENT_MAX_AGE_SEC) return null;
      const expected = createHmac("sha256", config.webhookSecret)
        .update(`${time}.${rawBody}`)
        .digest("hex");
      if (!constantTimeEqual(signature, expected)) return null;
      try {
        const uid = (JSON.parse(rawBody) as { uid?: unknown } | null)?.uid;
        return { videoRef: typeof uid === "string" && uid ? uid : null };
      } catch {
        return { videoRef: null };
      }
    },

    async listCaptions(videoRef) {
      const list = await call("listing captions", z.array(captionSchema), `${video(videoRef)}/captions`);
      return list.map(
        (c): VideoCaption => ({
          language: c.language,
          label: c.label || c.language,
          generated: c.generated === true,
          state: c.status === "inprogress" ? "in-progress" : c.status === "error" ? "failed" : "ready",
        }),
      );
    },

    async uploadCaptions(videoRef, language, vtt) {
      const form = new FormData();
      form.set("file", new Blob([vtt], { type: "text/vtt" }), "captions.vtt");
      await call("adding captions", captionSchema, captions(videoRef, language), {
        method: "PUT",
        body: form,
      });
    },

    async generateCaptions(videoRef, language) {
      await call("making captions", captionSchema, `${captions(videoRef, language)}/generate`, {
        method: "POST",
      });
    },

    async deleteCaptions(videoRef, language) {
      const response = await send(captions(videoRef, language), { method: "DELETE" });
      if (!response.ok && response.status !== 404) throw await refused("removing captions", response);
    },

    async minutesWatched(from, until) {
      const day = (date: Date) => date.toISOString().slice(0, 10);
      const response = await send(`${API}/graphql`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: `query MinutesWatched($account: string!, $from: Date, $until: Date) {
            viewer { accounts(filter: { accountTag: $account }) {
              streamMinutesViewedAdaptiveGroups(filter: { date_geq: $from, date_lt: $until }, limit: 1) {
                sum { minutesViewed }
              }
            } }
          }`,
          variables: { account: config.accountId, from: day(from), until: day(until) },
        }),
      });
      if (!response.ok) throw await refused("reading the minutes watched", response);
      const parsed = usageSchema.safeParse(await response.json());
      // GraphQL answers 200 with `errors`, for example when the token may not read analytics.
      if (!parsed.success) throw new VideoHostError("Video host: no minutes in the answer", 200);
      return parsed.data.data.viewer.accounts
        .flatMap((account) => account.streamMinutesViewedAdaptiveGroups)
        .reduce((total, group) => total + group.sum.minutesViewed, 0);
    },
  };
}
