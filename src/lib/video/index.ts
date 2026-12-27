import "server-only";

import { env } from "@/env";
import { cloudflareStream } from "@/lib/video/cloudflare-stream";
import type { VideoHost } from "@/lib/video/host";

/**
 * The video host, or null while its keys are not all set: then uploading is hidden and pasted links work as before.
 * The webhook secret is not needed for that, because the sweeper asks the host as well.
 */
export function getVideoHost(): VideoHost | null {
  const {
    CLOUDFLARE_ACCOUNT_ID: accountId,
    CLOUDFLARE_STREAM_API_TOKEN: apiToken,
    CLOUDFLARE_STREAM_CUSTOMER_CODE: customerCode,
    CLOUDFLARE_STREAM_SIGNING_KEY_ID: signingKeyId,
    CLOUDFLARE_STREAM_SIGNING_KEY: signingKeyJwk,
    CLOUDFLARE_STREAM_WEBHOOK_SECRET: webhookSecret,
  } = env;
  if (!accountId || !apiToken || !customerCode || !signingKeyId || !signingKeyJwk) return null;
  return cloudflareStream({
    accountId,
    apiToken,
    // Accepted with or without the prefix it has in the host's own addresses.
    customerCode: customerCode.replace(/^customer-/, ""),
    signingKeyId,
    signingKeyJwk,
    webhookSecret,
  });
}

export const isVideoUploadAvailable = () => getVideoHost() !== null;
