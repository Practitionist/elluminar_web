import crypto from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { streamProvider } from "@/lib/chat/stream";

/** The adapter for Stream, with the network replaced: what we send, and how we read what comes back. */

const SECRET = "stream-secret-for-tests";
const CHAT = "0193f7a0-0000-7000-8000-000000000001";
const PERSON = "0193f7a0-0000-7000-8000-000000000002";
const provider = streamProvider("key", SECRET);

type Sent = { method: string; path: string; body: Record<string, unknown> };
let sent: Sent[];
let answers: Array<[RegExp, unknown]>;

beforeEach(() => {
  sent = [];
  answers = [];
  vi.stubGlobal("fetch", async (url: string, init: { method: string; body?: string }) => {
    const { pathname, searchParams } = new URL(url);
    const payload = searchParams.get("payload");
    const body = JSON.parse(init.body ?? payload ?? "{}") as Record<string, unknown>;
    sent.push({ method: init.method, path: pathname, body });
    const answer = answers.find(([path]) => path.test(pathname))?.[1] ?? {};
    return new Response(JSON.stringify(answer), { status: 200 });
  });
});
afterEach(() => vi.unstubAllGlobals());

const webhook = (event: object) => {
  const body = JSON.stringify(event);
  return provider.readWebhook(body, crypto.createHmac("sha256", SECRET).update(body).digest("hex"));
};
const message = {
  id: "m1",
  text: "Hello",
  type: "regular",
  user: { id: PERSON },
  created_at: "2027-01-10T10:00:00.123456Z",
};

describe("a webhook", () => {
  it("counts only with the service's signature", () => {
    const body = JSON.stringify({ type: "message.new" });
    for (const signature of ["", "x", "0".repeat(64)]) {
      expect(provider.readWebhook(body, signature)).toBeNull();
    }
  });

  it("is read into a message", () => {
    expect(webhook({ type: "message.new", cid: `project_chat:${CHAT}`, message })).toEqual({
      type: "message.new",
      event: {
        type: "message",
        chatId: CHAT,
        message: {
          ref: "m1",
          authorId: PERSON,
          body: "Hello",
          announcement: false,
          sentAt: new Date("2027-01-10T10:00:00.123Z"),
          deletedAt: null,
        },
      },
    });
  });

  it("reads the announcement mark wherever the service puts it", () => {
    for (const mark of [{ announcement: true }, { custom: { announcement: true } }]) {
      const read = webhook({ type: "message.new", cid: `cohort_chat:${CHAT}`, message: { ...message, ...mark } });
      expect(read?.event).toMatchObject({ message: { announcement: true } });
    }
  });

  it("gives a deletion a time, and a reading its person", () => {
    const created_at = "2027-01-10T11:00:00Z";
    expect(webhook({ type: "message.deleted", cid: `project_chat:${CHAT}`, message, created_at })?.event).toMatchObject({
      message: { deletedAt: new Date(created_at), body: "Hello" },
    });
    expect(webhook({ type: "message.read", cid: `project_chat:${CHAT}`, user: { id: PERSON }, created_at })?.event).toEqual(
      { type: "read", chatId: CHAT, userId: PERSON, at: new Date(created_at) },
    );
  });

  it("is ignored for another kind of chat, another event, and lines the service wrote itself", () => {
    const events = [
      { type: "message.new", cid: `messaging:${CHAT}`, message },
      { type: "message.new", cid: "project_chat:not-ours", message },
      { type: "member.added", cid: `project_chat:${CHAT}` },
      { type: "message.new", cid: `project_chat:${CHAT}`, message: { ...message, type: "system" } },
      { type: "message.new", cid: `project_chat:${CHAT}`, message: { ...message, user: { id: "elluminar-system" } } },
    ];
    for (const event of events) expect(webhook(event)?.event, JSON.stringify(event)).toBeNull();
  });
});

describe("the token", () => {
  it("is for one person and ends within an hour", () => {
    const { token, userId, channel } = provider.credentials({ id: CHAT, kind: "COHORT" }, PERSON);
    const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as {
      user_id: string;
      iat: number;
      exp: number;
    };
    expect({ userId, channel, user: claims.user_id }).toEqual({
      userId: PERSON,
      channel: { type: "cohort_chat", id: CHAT },
      user: PERSON,
    });
    expect(claims.exp - claims.iat).toBe(3600);
    expect(token).not.toContain(SECRET);
  });
});

describe("the settings", () => {
  it("take every right from the kinds that come with the account, and give members only what a chat needs", async () => {
    answers.push(
      [/channeltypes$/, { channel_types: { messaging: {}, livestream: {} } }],
      [/calltypes$/, { call_types: { default: { grants: { user: ["create-call"], admin: ["x"] } } } }],
    );
    await provider.applySettings("https://example.test/api/webhooks/stream");
    const app = sent.find((s) => s.method === "PATCH" && s.path.endsWith("/app"))!;
    expect(app.body).toMatchObject({
      disable_permissions_checks: false,
      guest_user_creation_disabled: true,
      grants: { user: [], guest: [], anonymous: [] },
      event_hooks: [{ webhook_url: "https://example.test/api/webhooks/stream", enabled: true }],
    });
    const types = sent.filter((s) => s.path.includes("channeltypes") && s.method !== "GET");
    expect(types.slice(0, 2).map((t) => t.path.split("/").at(-1))).toEqual(["messaging", "livestream"]);
    for (const { body } of types.slice(0, 2)) {
      expect(body.grants).toMatchObject({ user: [], channel_member: [], channel_moderator: [] });
    }
    // Ours come last: until everything else is locked, no chat can be made.
    const ours = types.slice(2);
    expect(ours.map((t) => t.body.name)).toEqual(["project_chat", "cohort_chat"]);
    for (const { body } of ours) {
      expect(body).toMatchObject({ uploads: false, replies: false, read_events: true });
      const grants = body.grants as Record<string, string[]>;
      expect(grants.user).toEqual([]);
      expect(grants.channel_member).toEqual(["read-channel", "create-message", "add-links", "delete-message-owner"]);
    }
    const calls = sent.find((s) => s.path.includes("calltypes/default"))!;
    expect(calls.body.grants).toEqual({ user: [], admin: [] });
  });
});

describe("a chat's members", () => {
  it("are read page by page, with their side", async () => {
    const member = (n: number, channel_role = "channel_member") => ({ user_id: String(n).padStart(3, "0"), channel_role });
    const pages = [Array.from({ length: 100 }, (_, i) => member(i)), [member(100, "channel_moderator")]];
    answers.push([/\/query$/, { members: [], messages: [], channel: { frozen: true } }]);
    vi.stubGlobal("fetch", async (url: string) =>
      new Response(
        JSON.stringify(
          new URL(url).pathname.endsWith("/members")
            ? { members: pages.shift() }
            : { members: [], messages: [{ ...message, created_at: 1.8e18 }], channel: { frozen: true } },
        ),
      ),
    );
    const chat = await provider.readChat({ id: CHAT, kind: "COHORT" });
    expect(chat.open).toBe(false);
    expect(chat.members.size).toBe(101);
    expect(chat.members.get("100")).toBe("TEAM");
    expect(chat.messages[0]!.sentAt).toEqual(new Date(1.8e12));
  });

  it("change in groups of 100, the ones who leave first", async () => {
    const add = Array.from({ length: 150 }, (_, i) => ({ userId: `new${i}`, side: "STUDENT" as const }));
    await provider.setMembers({ id: CHAT, kind: "COHORT" }, { add, remove: ["old"] });
    expect(sent.map((s) => Object.keys(s.body)[0])).toEqual([
      "remove_members",
      "add_members",
      "assign_roles",
      "add_members",
      "assign_roles",
    ]);
    expect(sent[1]!.body.add_members).toHaveLength(100);
  });
});
