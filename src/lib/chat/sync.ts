import "server-only";

import { after } from "next/server";

import { env } from "@/env";
import type { ChatSide } from "@/generated/prisma/enums";
import { copyMessages } from "@/lib/chat/copy";
import { chatConfigured, chatProvider, configuredProvider } from "@/lib/chat/current";
import { type ChatScope, type DesiredChat, desiredChats } from "@/lib/chat/members";
import type { ChatProvider } from "@/lib/chat/provider";
import { db } from "@/lib/db";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";
import { createRunReporter } from "@/lib/observability/throttled-capture";
import { keptSince } from "@/lib/retention";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/**
 * Makes the provider's chats match `desiredChats`. Doors that take access away call `chatsChanged`; the sweep repeats
 * the comparison for all chats every 15 minutes, which also catches what ends by date and whatever a door missed.
 */

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
/** Longer than one chat ever takes, so a run that died does not hold it for long. */
const LEASE_MS = 2 * MINUTE;
/** After an answer to somebody, where no timer says until when. */
const AFTERWARDS_MS = 60_000;
/** How often the provider's own list is read again, which also brings in messages whose event was lost. */
const FULL_CHECK_MS = DAY;
const USERS_WARN_AT = 0.7;

const same = (a: Array<{ userId: string; side: ChatSide }>, b: typeof a) => {
  const sides = new Map(a.map((m) => [m.userId, m.side]));
  return a.length === b.length && b.every((m) => sides.get(m.userId) === m.side);
};

/** Whether what we last told the provider is still right. A chat that never had to exist needs nothing. */
export function isInStep(chat: DesiredChat): boolean {
  if (!chat.row?.readyAt) return !chat.open || !chat.people.some((p) => p.side === "STUDENT");
  // No time of a check: a run stopped halfway, so what the provider has is not known.
  if (!chat.row.checkedAt) return false;
  return chat.open === (chat.row.closedAt === null) && same(chat.row.members, chat.people);
}

type SyncResult = { chatsSynced: number; chatsFailed: number };

/** Brings every chat in the scope in step. Never throws: a chat that fails is reported and tried by the next sweep. */
export async function syncChats(
  scope: ChatScope,
  opts: { now?: Date; until?: Until } = {},
): Promise<SyncResult> {
  const result = { chatsSynced: 0, chatsFailed: 0 };
  const provider = await chatProvider();
  if (!provider) return result;
  const now = opts.now ?? new Date();
  const until = opts.until ?? Date.now() + AFTERWARDS_MS;
  const failures = createRunReporter("chat");
  const chats = await desiredChats(scope, now);
  const stale = (chat: DesiredChat) =>
    chat.open && !!chat.row?.checkedAt && now.getTime() - chat.row.checkedAt.getTime() > FULL_CHECK_MS;
  // What is out of step first: the daily second look can wait.
  const due = [...chats.filter((c) => !isInStep(c)), ...chats.filter((c) => isInStep(c) && stale(c))];
  for (const chat of due) {
    if (timeIsUp(until)) break;
    try {
      if (await syncOne(provider, chat, now)) result.chatsSynced += 1;
    } catch (err) {
      result.chatsFailed += 1;
      failures.add("chat-not-synced", err, { kind: chat.kind, subjectId: chat.subjectId });
    }
  }
  failures.flush();
  return result;
}

/** False when another run has the chat: that run looks again before it lets go. */
async function syncOne(provider: ChatProvider, seen: DesiredChat, now: Date): Promise<boolean> {
  const chatId = seen.row?.id ?? (await createRow(seen));
  const lease = new Date(Date.now() + LEASE_MS);
  const claim = async () =>
    (
      await db.chat.updateMany({
        where: { id: chatId, OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }] },
        data: { leaseUntil: lease },
      })
    ).count === 1;
  // The other run may have read the old state already. Waiting for it is what makes the newest state win.
  for (let tries = 0; !(await claim()); tries++) {
    if (tries === 5) return false;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  try {
    // Read again under the lease, and once more after writing, in case it changed while the provider was asked.
    for (let round = 0; round < 3; round++) {
      const [chat] = await desiredChats({ chatId }, now);
      if (!chat || (round > 0 && isInStep(chat))) break;
      await apply(provider, chatId, chat, now);
    }
  } finally {
    await db.chat.updateMany({ where: { id: chatId, leaseUntil: lease }, data: { leaseUntil: null } });
  }
  return true;
}

async function createRow(chat: DesiredChat): Promise<string> {
  const subject =
    chat.kind === "PROJECT" ? { projectRunId: chat.subjectId } : { cohortId: chat.subjectId };
  const where = { organizationId: chat.organizationId, ...subject };
  await db.chat.createMany({ data: [where], skipDuplicates: true });
  return (await db.chat.findFirstOrThrow({ where, select: { id: true } })).id;
}

async function apply(provider: ChatProvider, chatId: string, chat: DesiredChat, now: Date) {
  const ref = { id: chatId, kind: chat.kind };
  const there = await provider.readChat(ref);
  await db.chat.update({
    where: { id: chatId },
    data: { checkedAt: null, readyAt: chat.row?.readyAt ?? now },
  });
  const wanted = new Map(chat.people.map((p) => [p.userId, p]));
  const add = chat.people.filter((p) => there.members.get(p.userId) !== p.side);
  const remove = [...there.members.keys()].filter((id) => !wanted.has(id));

  // Whoever loses access goes first, so a failure further down never leaves them in.
  if (remove.length > 0) await provider.setMembers(ref, { add: [], remove });
  if (there.open !== chat.open) await provider.setOpen(ref, chat.open);
  if (add.length > 0) {
    await provider.saveUsers(add.map((p) => ({ id: p.userId, name: p.name })));
    await db.chatAccount.createMany({
      data: add.map((p) => ({ userId: p.userId })),
      skipDuplicates: true,
    });
    await provider.setMembers(ref, { add, remove: [] });
  }

  await db.$transaction(async (tx) => {
    await tx.chatMember.updateMany({
      where: { chatId, leftAt: null, userId: { notIn: [...wanted.keys()] } },
      data: { leftAt: now },
    });
    await tx.chatMember.createMany({
      data: chat.people.map(({ userId, side }) => ({ chatId, userId, side })),
      skipDuplicates: true,
    });
    for (const side of ["STUDENT", "TEAM"] as const) {
      const userId = { in: chat.people.filter((p) => p.side === side).map((p) => p.userId) };
      await tx.chatMember.updateMany({
        where: { chatId, userId, OR: [{ leftAt: { not: null } }, { side: { not: side } }] },
        data: { side, leftAt: null },
      });
    }
    await tx.chat.update({ where: { id: chatId }, data: { checkedAt: now } });
    // The first moment it closed is what the retention time counts from.
    if (chat.open) await tx.chat.update({ where: { id: chatId }, data: { closedAt: null } });
    else await tx.chat.updateMany({ where: { id: chatId, closedAt: null }, data: { closedAt: now } });
  });
  await copyMessages(chatId, there.messages);
}

/** Call it after the commit of anything that ends or changes access to a project or a cohort. */
export function chatsChanged(scope: ChatScope) {
  if (!chatConfigured()) return;
  after(async () => {
    await syncChats(scope);
  });
}

/** Deletes an erased person at the service and empties our copy. False while an open report still needs their words. */
async function forgetPerson(provider: ChatProvider, userId: string, now: Date): Promise<boolean> {
  await provider.deleteUser(userId);
  // What an open report is about stays until staff have closed it; the next run finds the account again.
  const kept = await db.chatMessage.count({
    where: { authorId: userId, chat: { reports: { some: { closedAt: null } } } },
  });
  await db.chatMessage.updateMany({
    where: { authorId: userId, chat: { reports: { none: { closedAt: null } } } },
    data: { body: "", deletedAt: now },
  });
  if (kept > 0) return false;
  await db.chatAccount.update({ where: { userId }, data: { deletedAt: now } });
  return true;
}

/** The same for one person, right after their erasure. True once nothing of them is left, or they never had a chat. */
export async function forgetInChats(userId: string, now = new Date()): Promise<boolean> {
  const account = await db.chatAccount.findUnique({ where: { userId }, select: { deletedAt: true } });
  if (!account || account.deletedAt) return true;
  const provider = await configuredProvider();
  // Without keys nothing can be deleted there, and an account means that there were keys.
  return provider ? forgetPerson(provider, userId, now) : false;
}

/**
 * The daily part: people who were erased, chats past their time, and the provider's limit of people per month. Also
 * while staff have switched chat off, because the first two are owed either way.
 */
export async function maintainChats(now = new Date(), until: Until = Infinity) {
  const results = { chatPeopleErased: 0, chatsDeleted: 0, chatUsersThisMonth: 0 };
  const provider = await configuredProvider();
  if (!provider) return results;
  const failures = createRunReporter("chat");

  const erased = await db.chatAccount.findMany({
    where: { deletedAt: null, user: { erasedAt: { not: null } } },
    select: { userId: true },
    take: 50,
  });
  for (const { userId } of erased) {
    if (timeIsUp(until)) break;
    try {
      if (await forgetPerson(provider, userId, now)) results.chatPeopleErased += 1;
    } catch (err) {
      failures.add("chat-person-not-erased", err, { userId });
    }
  }

  const old = await db.chat.findMany({
    where: {
      closedAt: { lt: keptSince("chats", now) },
      reports: { none: { closedAt: null } },
    },
    select: { id: true, projectRunId: true },
    take: 50,
  });
  for (const { id, projectRunId } of old) {
    if (timeIsUp(until)) break;
    try {
      await provider.deleteChat({ id, kind: projectRunId ? "PROJECT" : "COHORT" });
      await db.$transaction([
        db.chatReport.deleteMany({ where: { chatId: id } }),
        db.chat.delete({ where: { id } }),
      ]);
      results.chatsDeleted += 1;
    } catch (err) {
      failures.add("chat-not-deleted", err, { chatId: id });
    }
  }
  failures.flush();
  // The messages have their own table; these rows only prove that an event was handled.
  await db.webhookEvent.deleteMany({
    where: { provider: "STREAM", receivedAt: { lt: keptSince("chatEvents", now) } },
  });

  const users = await db.chatAccount.count({
    where: { lastConnectedAt: { gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth())) } },
  });
  results.chatUsersThisMonth = users;
  const limit = env.STREAM_MONTHLY_USER_LIMIT ?? 1000;
  if (users >= limit * USERS_WARN_AT) {
    await notifyStaffDaily(
      "chat-users",
      {
        category: "DISCUSSION",
        title: "Chat is close to its monthly limit",
        body: `${users} of ${limit} people have used chat this month. At the limit the chat service may refuse new people or cost more. Raise the plan, then change STREAM_MONTHLY_USER_LIMIT.`,
        actionUrl: "/admin/chats",
      },
      now,
    );
  }
  return results;
}
