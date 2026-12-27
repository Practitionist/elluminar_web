import "server-only";

import type { ChatSide } from "@/generated/prisma/enums";
import { type DesiredChat, desiredChats } from "@/lib/chat/members";
import { chatPath } from "@/lib/chat/notices";
import { chatProvider } from "@/lib/chat/current";
import { db } from "@/lib/db";

/** What the pages read. Every answer starts from `desiredChats`, so a page is never ahead of or behind the rule. */

/** The chat and this person's place in it, or null when it is not theirs to see. */
export async function findChat(chatId: string, userId: string) {
  const [chat] = await desiredChats({ chatId });
  const me = chat?.people.find((p) => p.userId === userId);
  return chat?.row && me ? { chat, row: chat.row, me } : null;
}

export type ChatListItem = {
  id: string;
  title: string;
  kind: DesiredChat["kind"];
  href: string;
  open: boolean;
  unread: number;
  others: string[];
};

/** This person's chats on one side, the ones with unread messages first. Empty while chat is off. */
export async function listChats(
  userId: string,
  side: ChatSide,
  only?: { kind: DesiredChat["kind"]; organizationSlug?: string },
): Promise<ChatListItem[]> {
  if (!(await chatProvider())) return [];
  const chats = (await desiredChats({ userId })).filter(
    (c) =>
      c.row?.readyAt &&
      c.people.some((p) => p.userId === userId && p.side === side) &&
      (!only || c.kind === only.kind) &&
      (!only?.organizationSlug || c.organizationSlug === only.organizationSlug),
  );
  const items = await Promise.all(
    chats.map(async (c) => {
      const id = c.row!.id;
      const mine = await db.chatMember.findUnique({
        where: { chatId_userId: { chatId: id, userId } },
        select: { lastReadAt: true, user: { select: { chatBlocksMade: { select: { blockedId: true } } } } },
      });
      const unread = await db.chatMessage.count({
        where: {
          chatId: id,
          deletedAt: null,
          authorId: { notIn: [userId, ...(mine?.user.chatBlocksMade.map((b) => b.blockedId) ?? [])] },
          ...(mine?.lastReadAt ? { sentAt: { gt: mine.lastReadAt } } : {}),
        },
      });
      const other = c.kind === "PROJECT" ? c.people.filter((p) => p.userId !== userId) : [];
      return {
        id,
        title: c.title,
        kind: c.kind,
        href: chatPath({ id, kind: c.kind, slug: c.organizationSlug }, side),
        open: c.open,
        unread,
        others: other.map((p) => p.name),
      };
    }),
  );
  return items.sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || Number(b.open) - Number(a.open));
}

/** The link to a project's chat for its page, or null while chat is off or this person has no place in it. */
export async function projectChatLink(projectRunId: string, userId: string) {
  if (!(await chatProvider())) return null;
  const [chat] = await desiredChats({ projectRunId });
  const me = chat?.people.find((p) => p.userId === userId);
  if (!chat || !me || (!chat.open && !chat.row?.readyAt)) return null;
  const ready = chat.row?.readyAt ? chat.row.id : null;
  return {
    open: chat.open,
    href: ready && chatPath({ id: ready, kind: "PROJECT", slug: chat.organizationSlug }, me.side),
  };
}

export type ChatPageData = {
  chatId: string;
  title: string;
  kind: DesiredChat["kind"];
  organizationSlug: string;
  open: boolean;
  me: { userId: string; side: ChatSide };
  /** Also the ones who have left, whose messages are still there. */
  people: Array<{ userId: string; name: string; side: ChatSide }>;
  blocked: string[];
  muted: boolean;
};

export async function loadChatPage(chatId: string, userId: string, side: ChatSide): Promise<ChatPageData | null> {
  if (!(await chatProvider())) return null;
  const found = await findChat(chatId, userId);
  if (!found || found.me.side !== side) return null;
  const { chat, me } = found;
  const [members, blocks] = await Promise.all([
    db.chatMember.findMany({
      where: { chatId },
      select: { userId: true, side: true, mutedAt: true, user: { select: { name: true, erasedAt: true } } },
    }),
    db.chatBlock.findMany({ where: { blockerId: userId }, select: { blockedId: true } }),
  ]);
  const people = new Map(
    members.map((m) => [
      m.userId,
      { userId: m.userId, name: m.user.erasedAt ? "Deleted account" : m.user.name, side: m.side },
    ]),
  );
  for (const p of chat.people) people.set(p.userId, p);
  return {
    chatId,
    title: chat.title,
    kind: chat.kind,
    organizationSlug: chat.organizationSlug,
    open: chat.open,
    me: { userId, side: me.side },
    people: [...people.values()],
    blocked: blocks.map((b) => b.blockedId),
    muted: members.some((m) => m.userId === userId && m.mutedAt !== null),
  };
}
