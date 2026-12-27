"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { env } from "@/env";
import { writeAudit } from "@/lib/audit";
import { findChat } from "@/lib/chat/access";
import { CHAT_FLAG, chatProvider, configuredProvider } from "@/lib/chat/current";
import { isInStep, syncChats } from "@/lib/chat/sync";
import { WAITING } from "@/lib/complaints/kinds";
import { db } from "@/lib/db";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { ActionError, adminActionClient, ownerActionClient, rateLimit } from "@/lib/safe-action";

const NOT_YOURS = "This chat isn't open to you.";
const UNREACHABLE = "The chat can't be reached right now. Please try again in a few minutes.";

/** Lets the browser of the signed-in person, and nobody else, connect to a chat they belong to. */
export const connectChat = ownerActionClient
  .use(rateLimit("chat-connect"))
  .inputSchema(z.object({ chatId: z.uuid() }))
  .action(async ({ parsedInput: { chatId }, ctx }) => {
    const userId = ctx.session.user.id;
    const provider = await chatProvider();
    if (!provider) throw new ActionError(UNREACHABLE);
    let found = await findChat(chatId, userId);
    if (!found) throw new ActionError(NOT_YOURS);
    if (!isInStep(found.chat)) {
      await syncChats({ chatId });
      found = await findChat(chatId, userId);
      if (!found) throw new ActionError(NOT_YOURS);
      if (!found.row.members.some((m) => m.userId === userId)) throw new ActionError(UNREACHABLE);
    }
    await db.chatAccount.update({ where: { userId }, data: { lastConnectedAt: new Date() } });
    return provider.credentials({ id: chatId, kind: found.chat.kind }, userId);
  });

export const muteChat = ownerActionClient
  .inputSchema(z.object({ chatId: z.uuid(), muted: z.boolean() }))
  .action(async ({ parsedInput: { chatId, muted }, ctx }) => {
    const { count } = await db.chatMember.updateMany({
      where: { chatId, userId: ctx.session.user.id, leftAt: null },
      data: { mutedAt: muted ? new Date() : null },
    });
    if (count !== 1) throw new ActionError(NOT_YOURS);
    return { ok: true };
  });

export const blockInChat = ownerActionClient
  .inputSchema(z.object({ chatId: z.uuid(), userId: z.uuid(), blocked: z.boolean() }))
  .action(async ({ parsedInput: { chatId, userId, blocked }, ctx }) => {
    const blockerId = ctx.session.user.id;
    if (userId === blockerId) throw new ActionError("You can't block yourself.");
    // Only somebody they share this chat with, so that ids cannot be tried out.
    const both = await db.chat.count({
      where: {
        id: chatId,
        AND: [
          { members: { some: { userId: blockerId, leftAt: null } } },
          { members: { some: { userId } } },
        ],
      },
    });
    if (both !== 1) throw new ActionError(NOT_YOURS);
    if (blocked) {
      await db.chatBlock.createMany({ data: [{ blockerId, blockedId: userId }], skipDuplicates: true });
    } else {
      await db.chatBlock.deleteMany({ where: { blockerId, blockedId: userId } });
    }
    return { ok: true };
  });

export const reportChat = ownerActionClient
  .use(rateLimit("chat-report"))
  .inputSchema(
    z.object({
      chatId: z.uuid(),
      messageRef: z.string().min(1).max(255).optional(),
      reason: z.enum(["HARASSMENT", "OFF_PLATFORM", "SPAM", "OTHER"]),
      details: z.string().trim().max(2000).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const userId = ctx.session.user.id;
    if (!(await findChat(parsedInput.chatId, userId))) throw new ActionError(NOT_YOURS);
    await db.$transaction(async (tx) => {
      await tx.chatReport.create({
        data: { ...parsedInput, details: parsedInput.details || null, reporterId: userId },
      });
      await notifyStaff(tx, {
        category: "COMPLAINT",
        title: "A chat was reported",
        body: "Someone asked us to look at a chat.",
        actionUrl: "/admin/chats",
      });
    });
    return { ok: true };
  });

/**
 * Prepares the chat service and switches chat on. Safe to press again, for example after a new release changed what the
 * service has to allow.
 */
export const setUpChat = adminActionClient.action(async ({ ctx }) => {
  const provider = await configuredProvider();
  if (!provider) {
    throw new ActionError("Add STREAM_API_KEY and STREAM_API_SECRET to the hosting settings first.");
  }
  await provider.applySettings(new URL("/api/webhooks/stream", env.NEXT_PUBLIC_APP_URL).href);
  const updatedById = ctx.session.user.id;
  await db.$transaction(async (tx) => {
    await tx.featureFlag.upsert({
      where: { key: CHAT_FLAG },
      create: {
        key: CHAT_FLAG,
        description: "Chat between students and their mentor or teaching team",
        enabled: true,
        updatedById,
      },
      update: { enabled: true, updatedById },
    });
    await writeAudit(tx, {
      actorId: updatedById,
      actorKind: "ADMIN",
      action: "chat.set_up",
      entityType: "FeatureFlag",
      entityId: CHAT_FLAG,
    });
  });
  revalidatePath("/admin/chats");
  return { ok: true };
});

const staffReason = z.union([
  z.object({ reportId: z.uuid() }),
  z.object({ complaintId: z.uuid() }),
]);

/** What gives staff the right to read this chat now: an open report about it, or an open complaint of one of its people. */
async function chatForStaff(chatId: string, reason: z.output<typeof staffReason>) {
  const because =
    "reportId" in reason
      ? { reports: { some: { id: reason.reportId, closedAt: null } } }
      : {
          members: {
            some: {
              user: { complaints: { some: { id: reason.complaintId, status: { in: [...WAITING] } } } },
            },
          },
        };
  const chat = await db.chat.findFirst({
    where: { id: chatId, ...because },
    select: { id: true, organizationId: true },
  });
  if (!chat) throw new ActionError("There is no open report or complaint about this chat.");
  return chat;
}

const recordStaff = (
  reason: z.output<typeof staffReason>,
  chat: { id: string; organizationId: string },
  actorId: string,
  action: string,
) => ({
  actorId,
  actorKind: "ADMIN" as const,
  organizationId: chat.organizationId,
  action,
  entityType: "Chat",
  entityId: chat.id,
  changes: [
    "reportId" in reason
      ? { field: "reportId", after: reason.reportId }
      : { field: "complaintId", after: reason.complaintId },
  ],
});

/** Reads our copy of a chat for a report or complaint. Each time is recorded with who and why. */
export const readChatAsStaff = adminActionClient
  .inputSchema(z.object({ chatId: z.uuid(), reason: staffReason }))
  .action(async ({ parsedInput: { chatId, reason }, ctx }) => {
    const chat = await chatForStaff(chatId, reason);
    return db.$transaction(async (tx) => {
      await writeAudit(tx, recordStaff(reason, chat, ctx.session.user.id, "chat.read_by_staff"));
      const messages = await tx.chatMessage.findMany({
        where: { chatId },
        orderBy: { sentAt: "desc" },
        take: 500,
        select: {
          providerRef: true,
          body: true,
          sentAt: true,
          deletedAt: true,
          author: { select: { name: true } },
        },
      });
      return messages.reverse();
    });
  });

/** Takes a message down for everybody. Our copy keeps the text. */
export const removeChatMessage = adminActionClient
  .inputSchema(z.object({ chatId: z.uuid(), messageRef: z.string().min(1).max(255), reason: staffReason }))
  .action(async ({ parsedInput: { chatId, messageRef, reason }, ctx }) => {
    const provider = await chatProvider();
    if (!provider) throw new ActionError(UNREACHABLE);
    const chat = await chatForStaff(chatId, reason);
    const known = await db.chatMessage.count({ where: { chatId, providerRef: messageRef } });
    if (known !== 1) throw new ActionError("Message not found.");
    await provider.deleteMessage(messageRef);
    await db.$transaction(async (tx) => {
      await tx.chatMessage.updateMany({
        where: { chatId, providerRef: messageRef, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      await writeAudit(tx, recordStaff(reason, chat, ctx.session.user.id, "chat.message_removed"));
    });
    return { ok: true };
  });

export const closeChatReport = adminActionClient
  .inputSchema(z.object({ reportId: z.uuid() }))
  .action(async ({ parsedInput: { reportId }, ctx }) => {
    const closedById = ctx.session.user.id;
    await db.$transaction(async (tx) => {
      const { count } = await tx.chatReport.updateMany({
        where: { id: reportId, closedAt: null },
        data: { closedAt: new Date(), closedById },
      });
      if (count !== 1) throw new ActionError("This report is already closed.");
      await writeAudit(tx, {
        actorId: closedById,
        actorKind: "ADMIN",
        action: "chat.report_closed",
        entityType: "ChatReport",
        entityId: reportId,
      });
    });
    revalidatePath("/admin/chats");
    return { ok: true };
  });
