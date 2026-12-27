import "server-only";

import { env } from "@/env";
import type { ChatProvider } from "@/lib/chat/provider";
import { db } from "@/lib/db";

export const CHAT_FLAG = "chat";

/** Whether this installation has a chat service at all. Without both keys there is no chat anywhere, and no error. */
export const chatConfigured = () => Boolean(env.STREAM_API_KEY && env.STREAM_API_SECRET);

let provider: Promise<ChatProvider> | undefined;

/** The service itself, also while staff have chat switched off. Loaded on first use, because every page's code is near it. */
export async function configuredProvider(): Promise<ChatProvider | null> {
  if (!chatConfigured()) return null;
  return (provider ??= import("@/lib/chat/stream").then(({ streamProvider }) =>
    streamProvider(env.STREAM_API_KEY!, env.STREAM_API_SECRET!),
  ));
}

/** The service, or null while chat is off: no keys, or not switched on by staff (`setUpChat`). */
export async function chatProvider(): Promise<ChatProvider | null> {
  if (!chatConfigured()) return null;
  const flag = await db.featureFlag.findUnique({ where: { key: CHAT_FLAG }, select: { enabled: true } });
  return flag?.enabled ? configuredProvider() : null;
}
