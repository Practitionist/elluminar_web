import "server-only";

import { createHmac } from "node:crypto";

import { z } from "zod";

import { env } from "@/env";
import { constantTimeEqual } from "@/lib/http-guards";
import type { StopLinks } from "@/lib/notices/stop-links";

/**
 * The two links of somebody who waits for a course or project: yes, I want this, and no more of it. Each is signed with the
 * application's secret, names who waits (`waiterKey`) and works for its own purpose alone. Neither is stored. They reach
 * everything this person waits for, and end with the last entry.
 */
type Purpose = "confirm" | "stop";

const uuidSchema = z.uuid();

export const interestToken = (purpose: Purpose, waiterKey: string) =>
  `${waiterKey}.${createHmac("sha256", env.BETTER_AUTH_SECRET).update(`interest-${purpose}:${waiterKey}`).digest("base64url")}`;

/** Who a link is for, or null when we did not make the link for this purpose. */
export function readInterestToken(purpose: Purpose, token: string): string | null {
  const [key = ""] = token.split(".");
  return uuidSchema.safeParse(key).success && constantTimeEqual(token, interestToken(purpose, key)) ? key : null;
}

/** A stored question with its link, which is the same each time it is tried. */
export const withConfirmLink = (text: string, waiterKey: string) =>
  `${text}\n\nOpen this page to answer: ${env.NEXT_PUBLIC_APP_URL}/notify-me/${interestToken("confirm", waiterKey)}`;

export function interestStopLinks(waiterKey: string): StopLinks {
  const token = interestToken("stop", waiterKey);
  const app = env.NEXT_PUBLIC_APP_URL;
  return { page: `${app}/notify-me/stop/${token}`, oneClick: `${app}/api/notify-me/stop?token=${token}` };
}
