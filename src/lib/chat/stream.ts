import "server-only";

import { StreamClient } from "@stream-io/node-sdk";
import { z } from "zod";

import type { ChatSide } from "@/generated/prisma/enums";
import type {
  ChatProvider,
  ChatRef,
  ProviderEvent,
  ProviderMessage,
} from "@/lib/chat/provider";
import { isUuid } from "@/lib/route-params";

/**
 * Stream (getstream.io), chat only. The one server file that knows it (ADR 0031). Its server calls skip Stream's own
 * permission checks, so whatever calls this has decided who may do what.
 */

const CHANNEL_TYPE = { PROJECT: "project_chat", COHORT: "cohort_chat" } as const;
/** Makes every chat. A chat's maker can always read it, so no person may be that. */
const SYSTEM_USER = "elluminar-system";
const ROLE = { STUDENT: "channel_member", TEAM: "channel_moderator" } as const;
const MEMBERS_PER_CALL = 100;
const TOKEN_SECONDS = 60 * 60;
/** Stream's own list of English swear words. A message with one is refused and its author is told. */
const WORD_FILTER = { blocklist: "profanity_en_2020_v1", behavior: "block" } as const;
const WEBHOOK_EVENTS = ["message.new", "message.deleted", "message.read"];

const MEMBER_GRANTS = ["read-channel", "create-message", "add-links", "delete-message-owner"];
/** Every other role has nothing, so what is left is what a member of the chat may do. */
const NOTHING = { user: [], guest: [], anonymous: [], moderator: [], admin: [] };
const GRANTS = {
  PROJECT: { ...NOTHING, channel_member: MEMBER_GRANTS, channel_moderator: MEMBER_GRANTS },
  // The teaching team can take down a student's message.
  COHORT: {
    ...NOTHING,
    channel_member: MEMBER_GRANTS,
    channel_moderator: [...MEMBER_GRANTS, "delete-message"],
  },
};
/** No files, reactions, threads or edits: an edited message would leave two versions of what was said. */
const FEATURES = {
  automod: "disabled",
  automod_behavior: "flag",
  max_message_length: 4000,
  uploads: false,
  url_enrichment: false,
  reactions: false,
  replies: false,
  quotes: false,
  polls: false,
  mutes: false,
  search: false,
  custom_events: false,
  connect_events: false,
  typing_events: false,
  push_notifications: false,
  read_events: true,
  blocklists: [WORD_FILTER],
  commands: [],
} as const;

/** Stream sends times as text in a webhook and as nanoseconds since 1970 in an answer. */
const time = z
  .union([z.string(), z.number()])
  .transform((at) => new Date(typeof at === "number" ? at / 1e6 : at))
  .refine((at) => !Number.isNaN(at.getTime()), "not a time");

const messageSchema = z
  .object({
    id: z.string().min(1).max(255),
    text: z.string().nullish(),
    type: z.string(),
    user: z.object({ id: z.string() }),
    created_at: time,
    deleted_at: time.nullish(),
    announcement: z.unknown().optional(),
    custom: z.object({ announcement: z.unknown().optional() }).partial().nullish(),
  })
  .transform((m): ProviderMessage & { type: string } => ({
    type: m.type,
    ref: m.id,
    authorId: m.user.id,
    body: m.text ?? "",
    announcement: m.announcement === true || m.custom?.announcement === true,
    sentAt: m.created_at,
    deletedAt: m.deleted_at ?? null,
  }));

/** Written by a person who was not stopped by the filter. The service's own lines are not kept. */
const isSaid = (m: ProviderMessage & { type: string }) =>
  (m.type === "regular" || m.type === "deleted") && isUuid(m.authorId);

const eventSchema = z.object({
  type: z.string(),
  cid: z.string().nullish(),
  created_at: time.nullish(),
  message: z.unknown().optional(),
  user: z.object({ id: z.string() }).nullish(),
});

function toEvent(payload: z.output<typeof eventSchema>): ProviderEvent | null {
  const [type, chatId] = (payload.cid ?? "").split(":");
  const ours = Object.values<string>(CHANNEL_TYPE).includes(type ?? "");
  if (!ours || !chatId || !isUuid(chatId) || !WEBHOOK_EVENTS.includes(payload.type)) {
    return null;
  }
  if (payload.type === "message.read") {
    const userId = payload.user?.id;
    if (!userId || !isUuid(userId) || !payload.created_at) return null;
    return { type: "read", chatId, userId, at: payload.created_at };
  }
  const { type: kind, ...message } = messageSchema.parse(payload.message);
  if (!isSaid({ type: kind, ...message })) return null;
  if (payload.type === "message.deleted") message.deletedAt ??= payload.created_at ?? new Date();
  return { type: "message", chatId, message };
}

const isMissing = (err: unknown) =>
  (err as { metadata?: { responseCode?: number } }).metadata?.responseCode === 404;

export function streamProvider(apiKey: string, secret: string): ChatProvider {
  const stream = new StreamClient(apiKey, secret, { timeout: 8_000 });
  const channel = (chat: ChatRef) => stream.chat.channel(CHANNEL_TYPE[chat.kind], chat.id);

  return {
    async applySettings(webhookUrl) {
      await stream.upsertUsers([{ id: SYSTEM_USER, name: "Elluminar" }]);
      // Nobody can look up other people, rename themselves or sign in as a guest.
      await stream.updateApp({
        disable_auth_checks: false,
        disable_permissions_checks: false,
        guest_user_creation_disabled: true,
        enable_hook_payload_compression: false,
        grants: NOTHING,
        event_hooks: [
          {
            enabled: true,
            hook_type: "webhook",
            product: "chat",
            webhook_url: webhookUrl,
            event_types: WEBHOOK_EVENTS,
            channel_types: Object.values(CHANNEL_TYPE),
          },
        ],
      });
      // The kinds that come with an account let any person open chats and calls with anyone.
      const { channel_types: existing } = await stream.chat.listChannelTypes();
      for (const name of Object.keys(existing)) {
        if (Object.values<string>(CHANNEL_TYPE).includes(name)) continue;
        await stream.chat.updateChannelType({
          name,
          grants: { ...NOTHING, channel_member: [], channel_moderator: [] },
        });
      }
      const { call_types: calls } = await stream.video.listCallTypes();
      for (const [name, { grants }] of Object.entries(calls)) {
        await stream.video.updateCallType({
          name,
          grants: Object.fromEntries(Object.keys(grants).map((role) => [role, []])),
        });
      }
      for (const kind of ["PROJECT", "COHORT"] as const) {
        const settings = { name: CHANNEL_TYPE[kind], ...FEATURES, commands: [], blocklists: [WORD_FILTER] };
        if (!(settings.name in existing)) await stream.chat.createChannelType({ ...settings, grants: GRANTS[kind] });
        else await stream.chat.updateChannelType({ ...settings, grants: GRANTS[kind] });
      }
    },

    async saveUsers(users) {
      for (let i = 0; i < users.length; i += MEMBERS_PER_CALL) {
        await stream.upsertUsers(users.slice(i, i + MEMBERS_PER_CALL));
      }
    },

    async readChat(chat) {
      const state = await channel(chat).getOrCreate({
        state: true,
        messages: { limit: 100 },
        data: { created_by_id: SYSTEM_USER },
      });
      const members = new Map<string, ChatSide>();
      let after: string | undefined;
      for (;;) {
        const page = await channel(chat).queryMembers({
          payload: {
            filter_conditions: {},
            sort: [{ field: "user_id", direction: 1 }],
            limit: MEMBERS_PER_CALL,
            ...(after ? { user_id_gt: after } : {}),
          },
        });
        for (const m of page.members) {
          members.set(m.user_id, m.channel_role === ROLE.TEAM ? "TEAM" : "STUDENT");
        }
        after = page.members.at(-1)?.user_id;
        if (page.members.length < MEMBERS_PER_CALL) break;
      }
      const messages = state.messages.flatMap((raw) => {
        const read = messageSchema.safeParse(raw);
        return read.success && isSaid(read.data) ? [read.data] : [];
      });
      return { open: !state.channel?.frozen, members, messages };
    },

    async setMembers(chat, { add, remove }) {
      for (let i = 0; i < remove.length; i += MEMBERS_PER_CALL) {
        await channel(chat).update({ remove_members: remove.slice(i, i + MEMBERS_PER_CALL) });
      }
      for (let i = 0; i < add.length; i += MEMBERS_PER_CALL) {
        const people = add
          .slice(i, i + MEMBERS_PER_CALL)
          .map((m) => ({ user_id: m.userId, channel_role: ROLE[m.side] }));
        await channel(chat).update({ add_members: people });
        // Someone who was already in the chat keeps the old role unless it is set again.
        await channel(chat).update({ assign_roles: people });
      }
    },

    async setOpen(chat, open) {
      await channel(chat).updateChannelPartial({ set: { frozen: !open } });
    },

    async deleteMessage(ref) {
      await stream.chat.deleteMessage({ id: ref }).catch((err) => {
        if (!isMissing(err)) throw err;
      });
    },

    async deleteChat(chat) {
      await channel(chat)
        .delete({ hard_delete: true })
        .catch((err) => {
          if (!isMissing(err)) throw err;
        });
    },

    async deleteUser(userId) {
      await stream
        .deleteUsers({ user_ids: [userId], user: "hard", messages: "hard", conversations: "keep" })
        .catch((err) => {
          if (!isMissing(err)) throw err;
        });
    },

    credentials: (chat, userId) => ({
      apiKey,
      token: stream.generateUserToken({ user_id: userId, validity_in_seconds: TOKEN_SECONDS }),
      userId,
      channel: { type: CHANNEL_TYPE[chat.kind], id: chat.id },
    }),

    readWebhook(rawBody, signature) {
      if (!/^[0-9a-f]{64}$/.test(signature) || !stream.verifyWebhook(rawBody, signature)) return null;
      const payload = eventSchema.parse(JSON.parse(rawBody));
      return { type: payload.type, event: toEvent(payload) };
    },

    parseEvent: (rawBody) => toEvent(eventSchema.parse(JSON.parse(rawBody))),
  };
}
