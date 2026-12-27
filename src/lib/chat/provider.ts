import type { ChatSide } from "@/generated/prisma/enums";

/**
 * What the rest of the app needs from a chat service. Only `stream.ts` (server) and `client.ts` (browser) know
 * which one it is, so our own chat could take its place (ADR 0031). Every call is safe to repeat.
 */

export type ChatRef = { id: string; kind: "PROJECT" | "COHORT" };

export type ProviderMessage = {
  ref: string;
  authorId: string;
  body: string;
  announcement: boolean;
  sentAt: Date;
  deletedAt: Date | null;
};

export type ProviderEvent =
  | { type: "message"; chatId: string; message: ProviderMessage }
  | { type: "read"; chatId: string; userId: string; at: Date };

export type ChatCredentials = {
  apiKey: string;
  token: string;
  userId: string;
  channel: { type: string; id: string };
};

export interface ChatProvider {
  /** Locks the account down, then makes our two kinds of chat and the webhook. Until it has run, no chat can be made. */
  applySettings(webhookUrl: string): Promise<void>;
  saveUsers(users: Array<{ id: string; name: string }>): Promise<void>;
  /** Makes the chat if it is missing, and says what the service has: everybody in it and the latest messages. */
  readChat(chat: ChatRef): Promise<{
    open: boolean;
    members: Map<string, ChatSide>;
    messages: ProviderMessage[];
  }>;
  setMembers(
    chat: ChatRef,
    change: { add: Array<{ userId: string; side: ChatSide }>; remove: string[] },
  ): Promise<void>;
  /** A closed chat can be read by its members, and nobody can write in it. */
  setOpen(chat: ChatRef, open: boolean): Promise<void>;
  deleteMessage(ref: string): Promise<void>;
  /** Deletes the chat with all its messages. */
  deleteChat(chat: ChatRef): Promise<void>;
  /** Deletes the person and everything they wrote. The chats stay for the others. */
  deleteUser(userId: string): Promise<void>;
  /** What the browser needs to connect as this person, for an hour. The caller has checked who it is. */
  credentials(chat: ChatRef, userId: string): ChatCredentials;
  /** Null when the signature is not the service's. `event` is null for an event we have no use for. */
  readWebhook(
    rawBody: string,
    signature: string,
  ): { type: string; event: ProviderEvent | null } | null;
  /** The event in a body whose signature was checked before. */
  parseEvent(rawBody: string): ProviderEvent | null;
}
