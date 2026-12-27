import { createHmac } from "node:crypto";

import type { HostedVideo, VideoCaption, VideoHost } from "@/lib/video/host";

/**
 * In-memory stand-in for the video host. `arrive`, `finish` and `fail` are what happens at the host without us; the app
 * only learns of it by asking, or by an event signed with `event`.
 */
const SECRET = "test-video-secret";

type Stored = HostedVideo & { uploadUrl: string; maxDurationSec: number };

class FakeVideoHost implements VideoHost {
  readonly provider = "CLOUDFLARE_STREAM" as const;
  videos = new Map<string, Stored>();
  captions = new Map<string, VideoCaption[]>();
  minutes = 0;
  /** Every call to the host fails while this is set. */
  down = false;
  private seq = 0;

  reset() {
    this.videos.clear();
    this.captions.clear();
    this.minutes = 0;
    this.down = false;
    this.seq = 0;
  }

  private reach() {
    if (this.down) throw new Error("ETIMEDOUT");
  }

  async createUpload(input: { maxDurationSec: number }) {
    this.reach();
    const videoRef = `video${++this.seq}`;
    const uploadUrl = `https://upload.example.test/${videoRef}`;
    this.videos.set(videoRef, {
      state: "waiting",
      isPrivate: true,
      durationSec: null,
      sizeBytes: null,
      failure: null,
      uploadUrl,
      maxDurationSec: input.maxDurationSec,
    });
    return { videoRef, uploadUrl };
  }

  async fetchVideo(videoRef: string) {
    this.reach();
    return this.videos.get(videoRef) ?? null;
  }

  async deleteVideo(videoRef: string) {
    this.reach();
    this.videos.delete(videoRef);
  }

  signPlayback(videoRef: string, expiresAt: Date) {
    const base = `https://play.example.test/${videoRef}-until-${expiresAt.getTime()}`;
    return { hlsUrl: `${base}/video.m3u8`, posterUrl: `${base}/poster.jpg` };
  }

  canReadEvents() {
    return true;
  }

  readEvent(rawBody: string, headers: Headers) {
    if (headers.get("x-test-signature") !== this.sign(rawBody)) return null;
    return { videoRef: (JSON.parse(rawBody) as { uid?: string }).uid ?? null };
  }

  async listCaptions(videoRef: string) {
    this.reach();
    return this.captions.get(videoRef) ?? [];
  }

  async uploadCaptions(videoRef: string, language: string) {
    this.reach();
    await this.deleteCaptions(videoRef, language);
    this.captions.get(videoRef)!.push({ language, label: language, generated: false, state: "ready" });
  }

  async generateCaptions(videoRef: string, language: string) {
    this.reach();
    const list = this.captions.get(videoRef) ?? [];
    list.push({ language, label: `${language} (auto)`, generated: true, state: "in-progress" });
    this.captions.set(videoRef, list);
  }

  async deleteCaptions(videoRef: string, language: string) {
    this.reach();
    const list = this.captions.get(videoRef) ?? [];
    this.captions.set(videoRef, list.filter((c) => c.language !== language));
  }

  async minutesWatched() {
    this.reach();
    return this.minutes;
  }

  // ── what happens at the host ─────────────────────────────────────

  private change(uploadUrl: string, change: Partial<Stored>) {
    const entry = [...this.videos].find(([, v]) => v.uploadUrl === uploadUrl);
    if (!entry) throw new Error("no such upload");
    this.videos.set(entry[0], { ...entry[1], ...change });
    return entry[0];
  }

  arrive(uploadUrl: string) {
    return this.change(uploadUrl, { state: "processing" });
  }

  finish(uploadUrl: string, durationSec = 300) {
    return this.change(uploadUrl, { state: "ready", durationSec, sizeBytes: 1000 });
  }

  fail(uploadUrl: string) {
    return this.change(uploadUrl, { state: "failed", failure: "DAMAGED" });
  }

  private sign(rawBody: string) {
    return createHmac("sha256", SECRET).update(rawBody).digest("hex");
  }

  /** A request body and headers as the host would send them. */
  event(videoRef: string, extra: object = {}) {
    const body = JSON.stringify({ uid: videoRef, ...extra });
    return { body, headers: { "x-test-signature": this.sign(body) } };
  }
}

export const fakeVideoHost = new FakeVideoHost();
