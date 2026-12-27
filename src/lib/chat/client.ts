import type { MessageResponse } from "stream-chat";

import type { ChatCredentials } from "@/lib/chat/provider";

/**
 * The browser's side of a chat. The page only knows `ChatRoom`; Stream's code is loaded when a chat is opened and
 * stays in this file (ADR 0031). What a person may do is decided by the service from their token, not here.
 */

export type RoomMessage = {
  ref: string;
  authorId: string;
  body: string;
  announcement: boolean;
  sentAt: number;
  deleted: boolean;
};

export type RoomState = {
  messages: RoomMessage[];
  hasOlder: boolean;
  /** False while the connection is lost. It comes back by itself. */
  online: boolean;
  /** Set when the chat becomes read only while the page is open. */
  closed: boolean;
  /** This person was taken out of the chat while the page was open. */
  removed: boolean;
};

export type SendResult = "sent" | "filtered" | "failed";

export interface ChatRoom {
  /** `ref` names the message, so that trying again never sends it twice. */
  send(message: { ref: string; body: string; announcement: boolean }): Promise<SendResult>;
  loadOlder(): Promise<void>;
  remove(ref: string): Promise<boolean>;
  markRead(): void;
  close(): void;
}

const PAGE = 50;
/** Stream's code for a message that a filter refused. */
const FILTERED = 73;

const toMessage = (m: MessageResponse): RoomMessage => ({
  ref: m.id,
  authorId: m.user?.id ?? "",
  body: m.text ?? "",
  announcement: (m.custom as { announcement?: unknown } | undefined)?.announcement === true,
  sentAt: m.created_at / 1e6,
  deleted: Boolean(m.deleted_at) || m.type === "deleted",
});

/** Newest version of each message, in the order they were sent. A deletion is never undone by an older copy. */
export function mergeMessages(known: RoomMessage[], incoming: RoomMessage[]): RoomMessage[] {
  const byRef = new Map(known.map((m) => [m.ref, m]));
  for (const m of incoming) {
    const deleted = m.deleted || byRef.get(m.ref)?.deleted === true;
    byRef.set(m.ref, { ...m, deleted, body: deleted ? "" : m.body });
  }
  return [...byRef.values()].sort((a, b) => a.sentAt - b.sentAt || a.ref.localeCompare(b.ref));
}

/**
 * Connects and shows the latest messages. `credentials` is asked again whenever the service refuses the token, so
 * somebody who may no longer be here gets no new one. Rejects when the first connection fails.
 */
export async function openRoom(
  credentials: () => Promise<ChatCredentials>,
  onChange: (state: RoomState) => void,
): Promise<ChatRoom> {
  const [{ StreamChat }, first] = await Promise.all([import("stream-chat"), credentials()]);
  const client = new StreamChat(first.apiKey);
  let token: string | null = first.token;
  try {
    await client.connectUser({ id: first.userId }, async () => {
      const next = token ?? (await credentials()).token;
      token = null;
      return next;
    });
  } catch (err) {
    await client.disconnectUser().catch(() => undefined);
    throw err;
  }

  let state: RoomState = { messages: [], hasOlder: false, online: true, closed: false, removed: false };
  let gone = false;
  const update = (change: Partial<RoomState>) => {
    if (gone) return;
    state = { ...state, ...change };
    onChange(state);
  };
  const add = (messages: MessageResponse[]) =>
    mergeMessages(
      state.messages,
      messages.filter((m) => m.type === "regular" || m.type === "deleted").map(toMessage),
    );

  const channel = client.channel(first.channel.type, first.channel.id);
  const latest = async () => {
    const page = await channel.query({ state: true, watch: true, messages: { limit: PAGE } });
    // After a long absence there can be a gap between what is shown and this page, so it starts afresh.
    const known = new Set(state.messages.map((m) => m.ref));
    const joins = page.messages.length < PAGE || page.messages.some((m) => known.has(m.id));
    if (!joins) state = { ...state, messages: [] };
    update({
      messages: add(page.messages),
      hasOlder: joins && known.size > 0 ? state.hasOlder : page.messages.length === PAGE,
      closed: page.channel?.frozen === true,
      online: true,
    });
  };

  client.on("message.new", (e) => e.cid === channel.cid && update({ messages: add([e.message]) }));
  client.on("message.deleted", (e) => {
    if (e.cid !== channel.cid) return;
    update({ messages: add([{ ...e.message, type: "deleted" }]) });
  });
  client.on("channel.updated", (e) => e.cid === channel.cid && update({ closed: e.channel.frozen === true }));
  client.on("notification.removed_from_channel", (e) => e.cid === channel.cid && update({ removed: true }));
  // Online again only once what was missed has been read.
  const unwatch = client.wsConnection.state.subscribe(({ isHealthy }) => {
    if (!isHealthy) update({ online: false });
  });
  client.on("connection.recovered", () => void latest().catch(() => undefined));

  try {
    await latest();
  } catch (err) {
    await client.disconnectUser().catch(() => undefined);
    throw err;
  }

  return {
    async send({ ref, body, announcement }) {
      try {
        const { message } = await channel.sendMessage({
          message: { id: ref, text: body, ...(announcement ? { custom: { announcement: true } as object } : {}) },
          skip_enrich_url: true,
        });
        if (message.type === "error") return "filtered";
        update({ messages: add([message]) });
        return "sent";
      } catch (err) {
        const { code, message } = err as { code?: number; message?: string };
        // The first try had arrived after all, and only its answer was lost.
        if (message?.includes("already exists")) return "sent";
        return code === FILTERED ? "filtered" : "failed";
      }
    },
    async loadOlder() {
      const oldest = state.messages[0];
      if (!oldest) return;
      const page = await channel.query({ messages: { limit: PAGE, id_lt: oldest.ref } });
      update({ messages: add(page.messages), hasOlder: page.messages.length === PAGE });
    },
    async remove(ref) {
      try {
        const { message } = await client.deleteMessage({ id: ref });
        update({ messages: add([{ ...message, type: "deleted" }]) });
        return true;
      } catch {
        return false;
      }
    },
    markRead() {
      void channel.markRead().catch(() => undefined);
    },
    close() {
      gone = true;
      unwatch();
      void client.disconnectUser().catch(() => undefined);
    },
  };
}
