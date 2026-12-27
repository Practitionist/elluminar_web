import { beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ env: {} as Record<string, string | undefined> }));
vi.mock("@/env", () => env);
vi.mock("@/lib/db", () => ({ db: {} }));

import { uploadCaptionsSchema, videoFileSchema } from "@/lib/validation/video";
import { getVideoHost } from "@/lib/video";
import { minutesLevel } from "@/lib/video/jobs";
import { MAX_VIDEO_BYTES, MAX_VIDEO_SEC, reservedSeconds, UPLOAD_CHUNK_BYTES } from "@/lib/video/limits";
import { playbackEnds } from "@/lib/video/playback";

describe("without keys there is no video host", () => {
  const KEYS = {
    CLOUDFLARE_ACCOUNT_ID: "a",
    CLOUDFLARE_STREAM_API_TOKEN: "t",
    CLOUDFLARE_STREAM_CUSTOMER_CODE: "customer-abc",
    CLOUDFLARE_STREAM_SIGNING_KEY_ID: "k",
    CLOUDFLARE_STREAM_SIGNING_KEY: "j",
  };
  beforeEach(() => {
    env.env = {};
  });

  it("needs all five, and not the webhook secret", () => {
    expect(getVideoHost()).toBeNull();
    for (const missing of Object.keys(KEYS)) {
      env.env = { ...KEYS, [missing]: undefined };
      expect(getVideoHost(), missing).toBeNull();
    }
    env.env = KEYS;
    expect(getVideoHost()).not.toBeNull();
    expect(getVideoHost()!.canReadEvents()).toBe(false);
  });
});

describe("limits of one video", () => {
  it("sets aside what the browser read with a margin, and the most when it could not read it", () => {
    expect(reservedSeconds(600.2)).toBe(661);
    expect(reservedSeconds(MAX_VIDEO_SEC)).toBe(MAX_VIDEO_SEC);
    for (const unknown of [null, 0, NaN, Infinity]) expect(reservedSeconds(unknown)).toBe(MAX_VIDEO_SEC);
  });

  it("refuses an empty, too large or too long file", () => {
    const ok = (sizeBytes: number, durationSec: number | null) =>
      videoFileSchema.safeParse({ sizeBytes, durationSec }).success;
    expect(ok(1, null)).toBe(true);
    expect(ok(MAX_VIDEO_BYTES, MAX_VIDEO_SEC)).toBe(true);
    expect(ok(0, 10)).toBe(false);
    expect(ok(MAX_VIDEO_BYTES + 1, 10)).toBe(false);
    expect(ok(1, MAX_VIDEO_SEC + 1)).toBe(false);
  });

  it("sends pieces of a size the host takes", () => {
    expect(UPLOAD_CHUNK_BYTES % (256 * 1024)).toBe(0);
    expect(UPLOAD_CHUNK_BYTES).toBeGreaterThanOrEqual(5_242_880);
    expect(UPLOAD_CHUNK_BYTES).toBeLessThanOrEqual(209_715_200);
  });
});

it("a playback address outlasts the video by an hour, up to six hours", () => {
  const now = new Date("2027-01-10T00:00:00Z");
  expect(playbackEnds(600, now).toISOString()).toBe("2027-01-10T01:10:00.000Z");
  expect(playbackEnds(8 * 3600, now).toISOString()).toBe("2027-01-10T06:00:00.000Z");
});

it("staff are warned from four fifths of the monthly minutes", () => {
  expect([799, 800, 999, 1000].map((n) => minutesLevel(n, 1000))).toEqual([
    "below",
    "near",
    "near",
    "reached",
  ]);
});

it("captions are WebVTT, in a known language", () => {
  const parse = (language: string, vtt: string) =>
    uploadCaptionsSchema.safeParse({
      tenantSlug: "studio",
      lessonId: "0190a5b1-7c2e-7a3b-9c4d-5e6f7a8b9c0d",
      language,
      vtt,
    }).success;
  expect(parse("hi", "WEBVTT\n\n00:00.000 --> 00:01.000\nनमस्ते")).toBe(true);
  expect(parse("en", "\uFEFFWEBVTT")).toBe(true);
  expect(parse("en", "1\n00:00:00,000 --> 00:00:01,000\nHi")).toBe(false);
  expect(parse("en", "WEBVTTX")).toBe(false);
  expect(parse("xx", "WEBVTT")).toBe(false);
});
