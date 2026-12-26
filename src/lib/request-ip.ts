import { isIP } from "node:net";

/**
 * The caller's IP address, from the one header the host itself sets, never
 * from `x-forwarded-for` as the client sent it.
 *
 * - **Vercel** overwrites `x-forwarded-for` and does not forward external IPs,
 *   to prevent IP spoofing. `x-vercel-forwarded-for` is identical to it, and is
 *   not overwritten by a proxy in front of Vercel
 *   (https://vercel.com/docs/headers/request-headers). The first hop is the client.
 * - **Anywhere else** (a laptop, `vercel dev`, CI, a self-hosted `next start`) no
 *   header can be trusted, so there is no IP.
 *
 * The IP is only used to key rate limits for signed-out callers; signed-in
 * callers are keyed by user id.
 */

type HeaderReader = { get(name: string): string | null };

export type Host = "vercel" | "unknown";

export function currentHost(): Host {
  // `vercel env pull` puts VERCEL=1 on a laptop, with VERCEL_ENV=development.
  return process.env.VERCEL === "1" && process.env.VERCEL_ENV !== "development"
    ? "vercel"
    : "unknown";
}

export function clientIp(headers: HeaderReader, host: Host = currentHost()): string | null {
  const raw = host === "vercel" ? headers.get("x-vercel-forwarded-for")?.split(",")[0] : null;
  const ip = raw?.trim() ?? "";
  // Anything that is not an address is not used as a key.
  return isIP(ip) ? ip : null;
}
