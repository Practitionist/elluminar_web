import { timingSafeEqual } from "node:crypto";

/**
 * Checks shared by the unauthenticated machine endpoints (webhooks, cron).
 */

/**
 * Constant-time string comparison. Lengths are compared on the encoded bytes
 * first: `timingSafeEqual` throws on a length mismatch, and a multibyte value
 * can match in characters but not in bytes — which would turn a forged
 * credential into a 500 instead of a 401.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** `Authorization: Bearer <secret>`. No secret configured means nobody is authorised. */
export function bearerMatches(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  return constantTimeEqual(header, `Bearer ${secret}`);
}

/** Webhook bodies are a few kilobytes; anything near this is not from a vendor. */
export const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;

/**
 * Reads a request body as text, giving up once it passes `maxBytes`, so an
 * unauthenticated caller cannot make us buffer an arbitrary body before the
 * signature check rejects it. Returns null when the body is too large.
 */
export async function readBodyCapped(request: Request, maxBytes: number): Promise<string | null> {
  // Fast path for an honest header; the stream count below is what holds.
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
