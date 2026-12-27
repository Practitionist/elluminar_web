import "server-only";

import { generateRequestDetails } from "web-push";

import { env } from "@/env";
import { isPushEndpoint } from "@/lib/browser-messages/endpoints";

/** The Web Push standard (RFC 8030, 8291 and 8292). Nothing of the package leaves this file. */

export type PushTarget = { endpoint: string; p256dh: string; auth: string };
/** gone: the browser has ended it. refused: never as it is. later: worth another try. */
export type PushAnswer = "sent" | "gone" | "refused" | "later";

const TIMEOUT_MS = 10_000;

/** Encrypts the text for this one browser and hands it to its push service. */
export async function push(
  target: PushTarget,
  text: string,
  { usefulForSeconds, urgent }: { usefulForSeconds: number; urgent: boolean },
): Promise<PushAnswer> {
  if (!isPushEndpoint(target.endpoint)) return "refused";
  const { endpoint, headers, body } = generateRequestDetails(
    { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
    text,
    {
      vapidDetails: {
        // Where the push service can find us. The standard wants https.
        subject: env.NEXT_PUBLIC_APP_URL.replace(/^http:/, "https:"),
        publicKey: env.WEB_PUSH_PUBLIC_KEY!,
        privateKey: env.WEB_PUSH_PRIVATE_KEY!,
      },
      TTL: Math.max(0, Math.floor(usefulForSeconds)),
      urgency: urgent ? "high" : "normal",
    },
  );
  let status: number;
  try {
    // Not with the package's own sender: here a redirect is not followed and the time is limited as a whole.
    const response = await fetch(endpoint, {
      method: "POST",
      headers: Object.entries(headers)
        .filter(([name]) => name !== "Content-Length")
        .map(([name, value]): [string, string] => [name, String(value)]),
      body: new Uint8Array(body!),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    await response.body?.cancel();
  } catch {
    return "later";
  }
  if (status >= 200 && status < 300) return "sent";
  if (status === 404 || status === 410) return "gone";
  return status === 429 || status >= 500 ? "later" : "refused";
}
