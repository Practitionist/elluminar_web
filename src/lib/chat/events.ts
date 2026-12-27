import "server-only";

import { createHash } from "node:crypto";

import { copyMessages } from "@/lib/chat/copy";
import { configuredProvider } from "@/lib/chat/current";
import { chatFactsSelect, hoursNoticeKey, isToldAbout, noticeFor } from "@/lib/chat/notices";
import type { ChatProvider, ProviderEvent } from "@/lib/chat/provider";
import { db } from "@/lib/db";
import { notifyOnce } from "@/lib/notices";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/**
 * The provider's events. Each is stored once, by a hash of its signed body, before it is handled, and answered at
 * once: the provider only repeats within seconds, so the sweep is what tries a failed one again. Every step below may
 * run twice and in any order.
 */

const MAX_ATTEMPTS = 8;
const RETRY_AFTER_MS = 5 * 60_000;

export type Intake = "off" | "bad-signature" | "bad-payload" | "ignored" | "handled";

export async function receiveChatEvent(rawBody: string, signature: string): Promise<Intake> {
  // Also while staff have switched chat off: what is still said must reach our copy.
  const provider = await configuredProvider();
  if (!provider) return "off";
  let read: ReturnType<ChatProvider["readWebhook"]>;
  try {
    read = provider.readWebhook(rawBody, signature);
  } catch {
    return "bad-payload";
  }
  if (!read) return "bad-signature";
  if (!read.event) return "ignored";
  const eventRef = createHash("sha256").update(rawBody).digest("hex");
  const [stored] = await db.webhookEvent.createManyAndReturn({
    data: [{ provider: "STREAM", eventRef, eventType: read.type, signatureValid: true, rawBody }],
    skipDuplicates: true,
    select: { id: true },
  });
  const { event } = read;
  if (stored) await handle(stored.id, () => event);
  return "handled";
}

async function handle(id: string, parse: () => ProviderEvent | null) {
  try {
    const event = parse();
    if (!event) throw new Error("not an event we handle");
    if (event.type === "read") await markRead(event.chatId, event.userId, event.at);
    else await handleMessage(event);
    // The text now has its own row, with its own retention time.
    await db.webhookEvent.update({
      where: { id },
      data: {
        status: "PROCESSED",
        processedAt: new Date(),
        lastAttemptedAt: new Date(),
        attempts: { increment: 1 },
        rawBody: "",
        error: null,
      },
    });
  } catch (err) {
    await db.webhookEvent.update({
      where: { id },
      data: {
        status: "FAILED",
        lastAttemptedAt: new Date(),
        attempts: { increment: 1 },
        error: err instanceof Error ? err.name : "error",
      },
    });
    const failures = createRunReporter("chat");
    failures.add("event-failed", err, { webhookEventId: id });
    failures.flush();
  }
}

/** Tries again what failed, or was stored by a run that died. */
export async function retryChatEvents(now = new Date(), until: Until = Infinity) {
  const provider = await configuredProvider();
  if (!provider) return { chatEventsRetried: 0 };
  const waiting = await db.webhookEvent.findMany({
    where: {
      provider: "STREAM",
      status: { in: ["RECEIVED", "FAILED"] },
      attempts: { lt: MAX_ATTEMPTS },
      receivedAt: { lt: new Date(now.getTime() - RETRY_AFTER_MS) },
    },
    orderBy: { receivedAt: "asc" },
    take: 100,
    select: { id: true, rawBody: true },
  });
  let chatEventsRetried = 0;
  for (const { id, rawBody } of waiting) {
    if (timeIsUp(until)) break;
    // Its signature was checked before it was stored.
    await handle(id, () => provider.parseEvent(rawBody));
    chatEventsRetried += 1;
  }
  return { chatEventsRetried };
}

async function markRead(chatId: string, userId: string, at: Date) {
  await db.chatMember.updateMany({
    where: { chatId, userId, OR: [{ lastReadAt: null }, { lastReadAt: { lt: at } }] },
    data: { lastReadAt: at },
  });
}

async function handleMessage({ chatId, message }: Extract<ProviderEvent, { type: "message" }>) {
  const chat = await db.chat.findUnique({
    where: { id: chatId },
    select: chatFactsSelect,
  });
  // Deleted after its retention time, or made by hand at the provider.
  if (!chat) return;
  await copyMessages(chatId, [message]);
  // Whoever writes has read what came before.
  await markRead(chatId, message.authorId, message.sentAt);
  if (message.deletedAt) return;
  const people = await listeners(chatId, chat.cohortId !== null, message);
  // The key holds the hour, so a repeated event and a busy hour both tell a person once.
  await notifyOnce(
    people.map(({ userId, side }) => ({
      userId,
      kind: "chat-message",
      category: "DISCUSSION",
      ...noticeFor(chat, side),
      dedupeKey: hoursNoticeKey(chatId, message.sentAt),
    })),
  );
}

/** Who is told about a message now. Nobody who muted the chat, blocked the author, or has read it already. */
async function listeners(
  chatId: string,
  inCohort: boolean,
  message: { authorId: string; announcement: boolean; sentAt: Date },
) {
  const author = await db.chatMember.findUnique({
    where: { chatId_userId: { chatId, userId: message.authorId } },
    select: { side: true },
  });
  if (!author) return [];
  const told = (["STUDENT", "TEAM"] as const).filter((side) =>
    isToldAbout(side, { by: author.side, announcement: message.announcement, inCohort }),
  );
  return db.chatMember.findMany({
    where: {
      chatId,
      side: { in: told },
      leftAt: null,
      mutedAt: null,
      OR: [{ lastReadAt: null }, { lastReadAt: { lt: message.sentAt } }],
      user: { chatBlocksMade: { none: { blockedId: message.authorId } } },
    },
    select: { userId: true, side: true },
  });
}
