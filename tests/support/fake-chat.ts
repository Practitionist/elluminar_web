import crypto from "node:crypto";

import type { ChatSide } from "@/generated/prisma/enums";
import type { ChatProvider, ChatRef, ProviderEvent, ProviderMessage } from "@/lib/chat/provider";

/** In-memory stand-in for the chat service. Signatures are real HMACs with a test secret. */

const SECRET = "test_chat_secret";
type Room = { open: boolean; members: Map<string, ChatSide>; messages: ProviderMessage[] };

export function createFakeChat() {
  const rooms = new Map<string, Room>();
  const users = new Map<string, string>();
  const calls: string[] = [];
  /** The next calls to this method fail, as when the service is down. */
  const failing = new Set<string>();
  let hook: (() => Promise<void>) | null = null;
  const call = (name: string) => {
    calls.push(name);
    if (failing.has(name)) throw new Error(`chat service: ${name} failed`);
  };
  const room = (id: string) => {
    if (!rooms.has(id)) rooms.set(id, { open: true, members: new Map(), messages: [] });
    return rooms.get(id)!;
  };

  const provider: ChatProvider = {
    async applySettings(url) {
      call(`applySettings ${url}`);
    },
    async saveUsers(people) {
      call("saveUsers");
      for (const p of people) users.set(p.id, p.name);
    },
    async readChat(chat: ChatRef) {
      call("readChat");
      const there = room(chat.id);
      const copy = {
        open: there.open,
        members: new Map(there.members),
        messages: [...there.messages],
      };
      const run = hook;
      hook = null;
      await run?.();
      return copy;
    },
    async setMembers(chat, { add, remove }) {
      call("setMembers");
      const { members } = room(chat.id);
      for (const id of remove) members.delete(id);
      for (const m of add) {
        if (!users.has(m.userId)) throw new Error("chat service: no such user");
        members.set(m.userId, m.side);
      }
    },
    async setOpen(chat, open) {
      call("setOpen");
      room(chat.id).open = open;
    },
    async deleteMessage(ref) {
      call("deleteMessage");
      for (const r of rooms.values()) {
        for (const m of r.messages) if (m.ref === ref) m.deletedAt = new Date();
      }
    },
    async deleteChat(chat) {
      call("deleteChat");
      rooms.delete(chat.id);
    },
    async deleteUser(userId) {
      call("deleteUser");
      users.delete(userId);
      for (const r of rooms.values()) {
        r.members.delete(userId);
        r.messages = r.messages.filter((m) => m.authorId !== userId);
      }
    },
    credentials: (chat, userId) => ({
      apiKey: "key",
      token: `token-for-${userId}`,
      userId,
      channel: { type: chat.kind, id: chat.id },
    }),
    readWebhook(rawBody, signature) {
      const expected = crypto.createHmac("sha256", SECRET).update(rawBody).digest("hex");
      if (signature !== expected) return null;
      return { type: "test", event: provider.parseEvent(rawBody) };
    },
    parseEvent: (rawBody) =>
      JSON.parse(rawBody, (key, value) =>
        ["sentAt", "deletedAt", "at"].includes(key) && value ? new Date(value as string) : (value as unknown),
      ) as ProviderEvent | null,
  };

  return {
    provider,
    rooms,
    users,
    calls,
    failing,
    /** Who the service has in a chat, as "STUDENT:<id>". */
    membersOf: (chatId: string) =>
      [...(rooms.get(chatId)?.members ?? [])].map(([id, side]) => `${side}:${id}`).sort(),
    /** Runs once while the service is answering `readChat`: something else happens in the meantime. */
    during: (work: () => Promise<void>) => {
      hook = work;
    },
    sign: (event: ProviderEvent | null) => {
      const body = JSON.stringify(event);
      return { body, signature: crypto.createHmac("sha256", SECRET).update(body).digest("hex") };
    },
  };
}
