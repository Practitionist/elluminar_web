import { z } from "zod";

/**
 * The push services of the browsers. A subscription comes from the browser, so anybody can send us any address, and our server
 * would write to it: to a machine in our own network, for example. So only these are taken, over https and the usual port. We
 * ask when an address is stored and again before each message, and never follow a redirect.
 */
const PUSH_SERVICES = [
  // Chrome, Edge on Android, Brave, Opera, Samsung Internet
  /^fcm\.googleapis\.com$/,
  // Firefox
  /^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  // Edge on Windows
  /^(?:[a-z0-9-]+\.)+notify\.windows\.com$/,
  // Safari
  /^(?:[a-z0-9-]+\.)+push\.apple\.com$/,
];

export function isPushEndpoint(address: string): boolean {
  if (address.length > 1_000 || !URL.canParse(address)) return false;
  const { protocol, hostname, port, username, password } = new URL(address);
  return (
    protocol === "https:" && !port && !username && !password && PUSH_SERVICES.some((service) => service.test(hostname))
  );
}

const bytes = (length: number) =>
  z.string().regex(/^[\w-]+$/).refine((text) => Buffer.from(text, "base64url").length === length);

/** What a browser hands over when its owner allows messages. */
export const subscriptionSchema = z.object({
  endpoint: z.string().refine(isPushEndpoint, "We don't know this browser's message service."),
  // A point on the curve P-256, not compressed, and 16 random bytes.
  p256dh: bytes(65).refine((text) => Buffer.from(text, "base64url")[0] === 4),
  auth: bytes(16),
});
