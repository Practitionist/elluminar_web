import { createHmac, createPublicKey, generateKeyPairSync, verify } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cloudflareStream } from "@/lib/video/cloudflare-stream";
import { VideoHostError } from "@/lib/video/host";

/** The adapter against answers copied from the host's documentation. No account and no network. */

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SECRET = "webhook-secret";
const host = cloudflareStream({
  accountId: "acc",
  apiToken: "token",
  customerCode: "abc123",
  signingKeyId: "key1",
  signingKeyJwk: Buffer.from(JSON.stringify(privateKey.export({ format: "jwk" }))).toString("base64"),
  webhookSecret: SECRET,
});

const fetchMock = vi.fn();
const answer = (result: unknown, status = 200) =>
  new Response(JSON.stringify({ result, success: status < 400, errors: [] }), { status });
const VIDEO = {
  uid: "v1",
  readyToStream: true,
  requireSignedURLs: true,
  duration: 5.5,
  size: 383631,
  status: { state: "ready", pctComplete: "100.000000", errorReasonCode: "", errorReasonText: "" },
};

beforeEach(() => vi.stubGlobal("fetch", fetchMock.mockReset()));
afterEach(() => vi.unstubAllGlobals());

describe("starting an upload", () => {
  const input = {
    reference: "0190-id",
    sizeBytes: 300_000_000,
    maxDurationSec: 600,
    expiresAt: new Date("2027-02-27T07:20:50.123Z"),
  };

  it("asks for a private video with the size, the longest length and the end of the address", async () => {
    fetchMock.mockResolvedValue(
      new Response(null, {
        status: 201,
        headers: { location: "https://upload.cloudflarestream.com/x", "stream-media-id": "v1" },
      }),
    );
    expect(await host.createUpload(input)).toEqual({
      videoRef: "v1",
      uploadUrl: "https://upload.cloudflarestream.com/x",
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/acc/stream?direct_user=true");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer token",
      "Tus-Resumable": "1.0.0",
      "Upload-Length": "300000000",
    });
    const metadata = (init.headers["Upload-Metadata"] as string).split(",").map((p) => p.split(" "));
    const read = (key: string) =>
      Buffer.from(metadata.find(([k]) => k === key)?.[1] ?? "", "base64").toString();
    expect(metadata.some(([key]) => key === "requiresignedurls")).toBe(true);
    expect(read("maxDurationSeconds")).toBe("600");
    expect(read("expiry")).toBe("2027-02-27T07:20:50Z");
    expect(read("name")).toBe("0190-id");
  });

  it("says when the account has no room", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ errors: [{ code: 10011, message: "Storage capacity exceeded" }] }), {
        status: 413,
      }),
    );
    await expect(host.createUpload(input)).rejects.toMatchObject({ status: 413, isFull: true });
  });

  it("refuses an answer without an address", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 201 }));
    await expect(host.createUpload(input)).rejects.toBeInstanceOf(VideoHostError);
  });
});

describe("reading a video", () => {
  const read = async (video: object, status = 200) => {
    fetchMock.mockResolvedValue(answer(video, status));
    return host.fetchVideo("v1");
  };

  it("is ready only when it can be played and every quality is done", async () => {
    expect(await read(VIDEO)).toEqual({
      state: "ready",
      isPrivate: true,
      durationSec: 5.5,
      sizeBytes: 383631,
      failure: null,
    });
    for (const state of ["queued", "inprogress", "downloading", "something-new"]) {
      expect((await read({ ...VIDEO, status: { state } }))?.state).toBe("processing");
    }
    expect((await read({ ...VIDEO, readyToStream: false }))?.state).toBe("processing");
    expect((await read({ ...VIDEO, status: { state: "pendingupload" }, duration: -1 }))).toMatchObject({
      state: "waiting",
      durationSec: null,
    });
  });

  it("names the reason of a failure, however the field is spelt", async () => {
    for (const field of ["errorReasonCode", "errReasonCode"]) {
      const status = { state: "error", [field]: "ERR_DURATION_EXCEED_CONSTRAINT" };
      expect(await read({ ...VIDEO, status })).toMatchObject({ state: "failed", failure: "TOO_LONG" });
    }
    expect((await read({ ...VIDEO, status: { state: "error" } }))?.failure).toBe("UNKNOWN");
  });

  it("answers null for a video that is gone, and deleting one that is gone works", async () => {
    expect(await read({}, 404)).toBeNull();
    await expect(host.deleteVideo("v1")).resolves.toBeUndefined();
    fetchMock.mockResolvedValue(answer({}, 500));
    await expect(host.deleteVideo("v1")).rejects.toThrow("HTTP 500");
  });
});

describe("playback addresses", () => {
  it("hold a token signed for this video and this time", () => {
    const expiresAt = new Date(Date.now() + 3_600_000);
    const { hlsUrl, posterUrl } = host.signPlayback("v1", expiresAt);
    const token = /^https:\/\/customer-abc123\.cloudflarestream\.com\/([^/]+)\/manifest\/video\.m3u8$/.exec(
      hlsUrl,
    )?.[1];
    expect(posterUrl).toContain(token);
    expect(hlsUrl).not.toContain("/v1/");
    const [head, claims, signature] = token!.split(".");
    const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());
    expect(read(head!)).toEqual({ alg: "RS256", kid: "key1" });
    expect(read(claims!)).toEqual({
      sub: "v1",
      kid: "key1",
      exp: Math.floor(expiresAt.getTime() / 1000),
    });
    const key = createPublicKey(publicKey.export({ type: "spki", format: "pem" }));
    expect(
      verify("RSA-SHA256", Buffer.from(`${head}.${claims}`), key, Buffer.from(signature!, "base64url")),
    ).toBe(true);
  });

  it("never last longer than the host allows", () => {
    const { hlsUrl } = host.signPlayback("v1", new Date(Date.now() + 90 * 3_600_000));
    const claims = JSON.parse(Buffer.from(hlsUrl.split("/")[3]!.split(".")[1]!, "base64url").toString());
    expect(claims.exp * 1000 - Date.now()).toBeLessThanOrEqual(24 * 3_600_000);
  });
});

describe("events", () => {
  const now = new Date("2027-01-10T10:00:00Z");
  const seconds = now.getTime() / 1000;
  const body = JSON.stringify(VIDEO);
  const signed = (time: number, text = body, secret = SECRET) =>
    new Headers({
      "webhook-signature": `time=${time},sig1=${createHmac("sha256", secret).update(`${time}.${text}`).digest("hex")}`,
    });

  it("are read when the host signed them", () => {
    expect(host.readEvent(body, signed(seconds), now)).toEqual({ videoRef: "v1" });
    expect(host.readEvent("not json", signed(seconds, "not json"), now)).toEqual({ videoRef: null });
  });

  it("are refused when forged, changed, old or unsigned", () => {
    expect(host.readEvent(body, signed(seconds, body, "other"), now)).toBeNull();
    expect(host.readEvent(`${body} `, signed(seconds), now)).toBeNull();
    expect(host.readEvent(body, signed(seconds - 301), now)).toBeNull();
    expect(host.readEvent(body, new Headers(), now)).toBeNull();
    expect(host.readEvent(body, new Headers({ "webhook-signature": "time=x,sig1=é" }), now)).toBeNull();
  });
});

describe("captions and minutes", () => {
  it("reads the state of each language", async () => {
    fetchMock.mockResolvedValue(
      answer([
        { language: "en", label: "English (auto-generated)", generated: true, status: "inprogress" },
        { language: "hi", label: "हिन्दी", generated: false, status: "ready" },
      ]),
    );
    expect(await host.listCaptions("v1")).toEqual([
      { language: "en", label: "English (auto-generated)", generated: true, state: "in-progress" },
      { language: "hi", label: "हिन्दी", generated: false, state: "ready" },
    ]);
  });

  it("adds up the minutes, and fails when the token may not read them", async () => {
    const usage = (groups: number[]) => ({
      data: {
        viewer: {
          accounts: [
            { streamMinutesViewedAdaptiveGroups: groups.map((minutesViewed) => ({ sum: { minutesViewed } })) },
          ],
        },
      },
    });
    const month = [new Date("2027-01-01T00:00:00Z"), new Date("2027-01-11T05:00:00Z")] as const;
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(usage([2234]))));
    expect(await host.minutesWatched(...month)).toBe(2234);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).variables).toEqual({
      account: "acc",
      from: "2027-01-01",
      until: "2027-01-11",
    });
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(usage([]))));
    expect(await host.minutesWatched(...month)).toBe(0);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data: null, errors: [{}] })));
    await expect(host.minutesWatched(...month)).rejects.toBeInstanceOf(VideoHostError);
  });
});
