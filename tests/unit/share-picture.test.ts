import { afterEach, describe, expect, it, vi } from "vitest";

import { pictureForShare, readImageHeader } from "@/lib/seo/share-picture";
import { pictureOf } from "@/lib/ui/picture";

function png(width: number, height: number) {
  const bytes = Buffer.alloc(40);
  bytes.write("\x89PNG\r\n\x1a\n", "latin1");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}
/** A JPEG whose size stands behind another part, as in every real one. */
const jpeg = Buffer.from("ffd8ffe000040000ffc00011080120020003", "hex");

const picture = { url: "https://storage.test/a.png", alt: "A queue" };
const answer = (body: Buffer, status = 200) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(body), { status })));
afterEach(() => vi.unstubAllGlobals());

describe("the picture of a shared link", () => {
  it("reads the size of a PNG and a JPEG, and of nothing else", () => {
    expect(readImageHeader(png(1280, 720))).toEqual({ mime: "image/png", width: 1280, height: 720 });
    expect(readImageHeader(jpeg)).toEqual({ mime: "image/jpeg", width: 512, height: 288 });
    expect(readImageHeader(Buffer.from("<svg onload=alert(1)>".padEnd(60)))).toBeNull();
    expect(readImageHeader(Buffer.from("ffd8ff", "hex"))).toBeNull();
    expect(readImageHeader(Buffer.alloc(0))).toBeNull();
  });

  it("is the uploaded one when it can be drawn", async () => {
    answer(png(1280, 720));
    expect(await pictureForShare(picture)).toMatch(/^data:image\/png;base64,/);
  });

  it("is the plain image otherwise", async () => {
    expect(await pictureForShare(null)).toBeNull();
    for (const [body, status] of [
      [png(30_000, 30_000), 200],
      [png(0, 0), 200],
      [Buffer.from("not a picture, whatever its name says"), 200],
      [png(10, 10), 404],
    ] as const) {
      answer(body, status);
      expect(await pictureForShare(picture)).toBeNull();
    }
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("down"))));
    expect(await pictureForShare(picture)).toBeNull();
  });
});

describe("the address of a picture", () => {
  it("exists only for a file in the bucket that anyone can read", () => {
    const file = (bucket: string) => ({ thumbnailAlt: "A", thumbnailAsset: { bucket, path: "o/1/a.png" } });
    expect(pictureOf(file("uploads"))).toBeNull();
    expect(pictureOf({ thumbnailAlt: null, thumbnailAsset: null })).toBeNull();
  });
});
