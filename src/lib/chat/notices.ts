import "server-only";

import { env } from "@/env";
import type { ChatSide } from "@/generated/prisma/enums";
import { chatProvider } from "@/lib/chat/current";
import { db } from "@/lib/db";
import type { NewReminder, ReminderKind } from "@/lib/email/outbox";

/** Who hears about a chat they have not opened: a notice in the app at once, an email when it stays unread. */

const MINUTE = 60_000;
/** Someone who is reading along has seen it by then. */
const UNREAD_FOR_MS = 10 * MINUTE;
const EMAIL_GAP_MS = 60 * MINUTE;
const DAY_MS = 1_440 * MINUTE;
const CHAT_EMAIL_KIND: ReminderKind = "chat-unread";

type ChatFacts = {
  id: string;
  cohortId: string | null;
  organization: { slug: string };
  projectRun: { project: { product: { title: string } } } | null;
  cohort: { name: string; course: { product: { title: string } } } | null;
};

export const chatFactsSelect = {
  id: true,
  cohortId: true,
  organization: { select: { slug: true } },
  projectRun: { select: { project: { select: { product: { select: { title: true } } } } } },
  cohort: { select: { name: true, course: { select: { product: { select: { title: true } } } } } },
} as const;

/** Where this side opens the chat. */
export function chatPath(chat: { id: string; kind: "PROJECT" | "COHORT"; slug: string }, side: ChatSide) {
  if (side === "STUDENT") return `/learn/messages/${chat.id}`;
  return chat.kind === "PROJECT"
    ? `/mentor/messages/${chat.id}`
    : `/studio/${chat.slug}/messages/${chat.id}`;
}

const pathFor = (chat: ChatFacts, side: ChatSide) =>
  chatPath({ id: chat.id, kind: chat.cohortId ? "COHORT" : "PROJECT", slug: chat.organization.slug }, side);

const titleOf = (chat: ChatFacts) =>
  chat.projectRun?.project.product.title ?? `${chat.cohort!.course.product.title} · ${chat.cohort!.name}`;

export const noticeFor = (chat: ChatFacts, side: ChatSide) => ({
  title: "New message",
  body: titleOf(chat),
  actionUrl: pathFor(chat, side),
});

/** One notice for each chat and clock hour. */
export const hoursNoticeKey = (chatId: string, sentAt: Date) =>
  `chat:${chatId}:${sentAt.toISOString().slice(0, 13)}`;

/**
 * Whether someone on `listener`'s side is told about this message: the other side always, except that the students of a
 * cohort hear about announcements only, so that a lively group does not fill their inbox.
 */
export const isToldAbout = (
  listener: ChatSide,
  message: { by: ChatSide; announcement: boolean; inCohort: boolean },
) => listener !== message.by && (message.by === "STUDENT" || !message.inCohort || message.announcement);

/**
 * One email for each time somebody falls behind: its key is the first message they have not read, so more messages
 * change nothing until they have opened the chat. Never two in an hour for one chat. It says that there is a message,
 * not what it says.
 */
export async function unreadChatEmails(
  now: Date,
  only?: { aboutId: string; userId?: string },
): Promise<NewReminder[]> {
  if (!(await chatProvider())) return [];
  const recent = {
    deletedAt: null,
    // Longer than an email is of use, so that an old first message is still seen to be the first.
    sentAt: { gt: new Date(now.getTime() - 3 * DAY_MS), lte: new Date(now.getTime() - UNREAD_FOR_MS) },
  };
  const chats = await db.chat.findMany({
    where: { id: only?.aboutId, readyAt: { not: null }, messages: { some: recent } },
    select: {
      ...chatFactsSelect,
      members: {
        select: {
          userId: true,
          side: true,
          leftAt: true,
          mutedAt: true,
          lastReadAt: true,
          user: {
            select: {
              erasedAt: true,
              banned: true,
              chatBlocksMade: { select: { blockedId: true } },
            },
          },
        },
      },
      messages: {
        where: recent,
        orderBy: { sentAt: "asc" },
        select: { authorId: true, announcement: true, sentAt: true },
      },
    },
  });
  const tried = await db.outboxEmail.findMany({
    where: {
      kind: CHAT_EMAIL_KIND,
      aboutId: { in: chats.map((c) => c.id) },
      lastAttemptAt: { gt: new Date(now.getTime() - EMAIL_GAP_MS) },
    },
    select: { aboutId: true, userId: true, aboutAt: true },
  });

  return chats.flatMap((chat) => {
    const sides = new Map(chat.members.map((m) => [m.userId, m.side]));
    return chat.members.flatMap((m) => {
      if (m.leftAt || m.mutedAt || m.user.erasedAt || m.user.banned) return [];
      if (only?.userId && only.userId !== m.userId) return [];
      const blocked = new Set(m.user.chatBlocksMade.map((b) => b.blockedId));
      const first = chat.messages.find((message) => {
        const by = sides.get(message.authorId);
        return (
          by !== undefined &&
          (!m.lastReadAt || message.sentAt > m.lastReadAt) &&
          !blocked.has(message.authorId) &&
          isToldAbout(m.side, { by, announcement: message.announcement, inCohort: chat.cohortId !== null })
        );
      });
      if (!first) return [];
      const dueAt = new Date(first.sentAt.getTime() + UNREAD_FOR_MS);
      const usefulUntil = new Date(dueAt.getTime() + DAY_MS);
      const anotherJustNow = tried.some(
        (t) =>
          t.aboutId === chat.id &&
          t.userId === m.userId &&
          t.aboutAt.getTime() !== first.sentAt.getTime(),
      );
      if (usefulUntil <= now || anotherJustNow) return [];
      return [
        {
          aboutId: chat.id,
          aboutAt: first.sentAt,
          userId: m.userId,
          noticeKey: hoursNoticeKey(chat.id, first.sentAt),
          dueAt,
          usefulUntil,
          subject: `New message: ${titleOf(chat)}`,
          text: [
            `You have a new message in the chat of “${titleOf(chat)}”.`,
            "",
            `Read and answer it here: ${env.NEXT_PUBLIC_APP_URL}${pathFor(chat, m.side)}`,
            "",
            "You can turn these emails off for a chat with “Mute” on its page.",
          ].join("\n"),
        },
      ];
    });
  });
}
