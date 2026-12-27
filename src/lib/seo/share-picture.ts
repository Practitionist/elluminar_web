import "server-only";

import { MAX_PICTURE_BYTES } from "@/lib/learning/uploads";
import type { Picture } from "@/lib/ui/picture";

/** A large photo of a phone. Drawing the picture of a link unpacks every pixel, so more could use up the memory. */
const MAX_PIXELS = 17_000_000;
const TIMEOUT_MS = 3_000;

/** The type and size a PNG or JPEG file states in its first bytes, or null for anything else. */
export function readImageHeader(bytes: Buffer): { mime: string; width: number; height: number } | null {
  if (bytes.length > 24 && bytes.toString("latin1", 0, 8) === "\x89PNG\r\n\x1a\n") {
    return { mime: "image/png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return null;
  // A JPEG is a row of parts, each with its length. The one that starts the image has the size.
  for (let at = 2; at + 9 <= bytes.length && bytes[at] === 0xff; ) {
    const kind = bytes[at + 1]!;
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
      return { mime: "image/jpeg", width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
    }
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

/** The picture as the shared link's image needs it, or null: the link then has the plain image. */
export async function pictureForShare(picture: Picture | null): Promise<string | null> {
  if (!picture) return null;
  try {
    const response = await fetch(picture.url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    const image = bytes.length <= MAX_PICTURE_BYTES ? readImageHeader(bytes) : null;
    const pixels = image ? image.width * image.height : 0;
    if (!image || pixels === 0 || pixels > MAX_PIXELS) return null;
    return `data:${image.mime};base64,${bytes.toString("base64")}`;
  } catch {
    // Storage is slow or away. A shared link is not worth an error.
    return null;
  }
}
