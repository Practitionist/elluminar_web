import "server-only";

import { createHmac } from "node:crypto";

import { z } from "zod";

import { env } from "@/env";
import { constantTimeEqual } from "@/lib/http-guards";
import type { StopLinks } from "@/lib/notices/stop-links";

/**
 * The two links of somebody who waits for a course or project without an account: yes, I want this, and no more of it. Each
 * is signed with the application's secret, names one entry and works for its own purpose alone. Neither is stored, and both
 * end with the entry.
 */
type Purpose = "confirm" | "stop";

const uuidSchema = z.uuid();

export const interestToken = (purpose: Purpose, id: string) =>
  `${id}.${createHmac("sha256", env.BETTER_AUTH_SECRET).update(`interest-${purpose}:${id}`).digest("base64url")}`;

/** The entry a link is for, or null when we did not make the link for this purpose. */
export function readInterestToken(purpose: Purpose, token: string): string | null {
  const [id = ""] = token.split(".");
  return uuidSchema.safeParse(id).success && constantTimeEqual(token, interestToken(purpose, id)) ? id : null;
}

export const confirmPage = (id: string) =>
  `${env.NEXT_PUBLIC_APP_URL}/notify-me/${interestToken("confirm", id)}`;

export function interestStopLinks(id: string): StopLinks {
  const token = interestToken("stop", id);
  const app = env.NEXT_PUBLIC_APP_URL;
  return { page: `${app}/notify-me/stop/${token}`, oneClick: `${app}/api/notify-me/stop?token=${token}` };
}
