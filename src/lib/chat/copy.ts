import "server-only";

import type { ProviderMessage } from "@/lib/chat/provider";
import { db } from "@/lib/db";

/**
 * Stores messages in our own copy. Safe to repeat and in any order: a message is stored once, a deletion that comes
 * first stores it as deleted, and nothing brings a deleted one back. Returns the ones that were new.
 */
export async function copyMessages(chatId: string, messages: ProviderMessage[]) {
  if (messages.length === 0) return [];
  // An author we don't know would fail the whole batch.
  const authors = await db.user.findMany({
    where: { id: { in: [...new Set(messages.map((m) => m.authorId))] }, erasedAt: null },
    select: { id: true },
  });
  const known = new Set(authors.map((a) => a.id));
  const stored = await db.chatMessage.createManyAndReturn({
    data: messages
      .filter((m) => known.has(m.authorId))
      .map(({ ref, ...m }) => ({ chatId, providerRef: ref, ...m })),
    skipDuplicates: true,
    select: { providerRef: true },
  });
  for (const m of messages) {
    if (!m.deletedAt) continue;
    await db.chatMessage.updateMany({
      where: { chatId, providerRef: m.ref, deletedAt: null },
      data: { deletedAt: m.deletedAt },
    });
  }
  const refs = new Set(stored.map((s) => s.providerRef));
  return messages.filter((m) => refs.has(m.ref));
}
