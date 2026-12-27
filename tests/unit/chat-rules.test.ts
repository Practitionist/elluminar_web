import { beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({}) as Record<string, string | undefined>);
const flag = vi.hoisted(() => ({ findUnique: vi.fn(async (): Promise<{ enabled: boolean } | null> => null) }));
vi.mock("@/env", () => ({ env }));
vi.mock("@/lib/db", () => ({ db: { featureFlag: flag } }));

import { POST } from "@/app/api/webhooks/stream/route";
import { chatConfigured, chatProvider } from "@/lib/chat/current";
import type { DesiredChat } from "@/lib/chat/members";
import { chatPath, hoursNoticeKey, isToldAbout } from "@/lib/chat/notices";
import { chatsChanged, isInStep, maintainChats, syncChats } from "@/lib/chat/sync";

/** The rules that need no database: when chat is off, when a chat needs work, and who is told about a message. */

beforeEach(() => {
  for (const key of Object.keys(env)) delete env[key];
  flag.findUnique.mockReset();
  flag.findUnique.mockResolvedValue({ enabled: true });
});

describe("without the two keys", () => {
  it("there is no chat, no error and no question to the database", async () => {
    for (const only of [{}, { STREAM_API_KEY: "k" }, { STREAM_API_SECRET: "s" }]) {
      Object.assign(env, { STREAM_API_KEY: undefined, STREAM_API_SECRET: undefined }, only);
      expect(chatConfigured()).toBe(false);
      expect(await chatProvider()).toBeNull();
      expect(await syncChats({ all: true })).toEqual({ chatsSynced: 0, chatsFailed: 0 });
      expect(await maintainChats()).toMatchObject({ chatsDeleted: 0 });
      expect(() => chatsChanged({ all: true })).not.toThrow();
    }
    expect(flag.findUnique).not.toHaveBeenCalled();
  });

  it("the webhook answers that it is not set up", async () => {
    const request = new Request("http://localhost/api/webhooks/stream", { method: "POST", body: "{}" });
    expect((await POST(request as never)).status).toBe(503);
  });
});

it("with the keys, chat waits until staff have set it up", async () => {
  Object.assign(env, { STREAM_API_KEY: "k", STREAM_API_SECRET: "s" });
  flag.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ enabled: false });
  expect(await chatProvider()).toBeNull();
  expect(await chatProvider()).toBeNull();
  expect(await chatProvider()).not.toBeNull();
});

describe("whether a chat needs work", () => {
  const student = { userId: "s", side: "STUDENT" as const };
  const mentor = { userId: "m", side: "TEAM" as const };
  const row = { id: "c", readyAt: new Date(), checkedAt: new Date(), closedAt: null, members: [student, mentor] };
  const chat = (change: Partial<DesiredChat> = {}): DesiredChat => ({
    kind: "PROJECT",
    organizationId: "o",
    organizationSlug: "o",
    subjectId: "r",
    title: "Project",
    open: true,
    people: [student, mentor].map((p) => ({ ...p, name: p.userId })),
    row,
    ...change,
  });

  it.each([
    ["nothing changed", chat(), true],
    ["it has to be made", chat({ row: null }), false],
    ["it is over and was never made", chat({ row: null, open: false }), true],
    ["nobody is left to talk to", chat({ row: null, people: [{ ...mentor, name: "m" }] }), true],
    ["the mentor left", chat({ people: [{ ...student, name: "s" }] }), false],
    ["somebody changed sides", chat({ people: [student, { ...mentor, side: "STUDENT" as const }].map((p) => ({ ...p, name: "" })) }), false],
    ["it has to close", chat({ open: false }), false],
    ["it has to open again", chat({ row: { ...row, closedAt: new Date() } }), false],
    ["the last run stopped halfway", chat({ row: { ...row, checkedAt: null } }), false],
  ])("%s", (_, input, inStep) => expect(isInStep(input)).toBe(inStep));
});

describe("who is told about a message", () => {
  it("is the other side of a project", () => {
    const message = { announcement: false, inCohort: false };
    expect(isToldAbout("TEAM", { by: "STUDENT", ...message })).toBe(true);
    expect(isToldAbout("STUDENT", { by: "TEAM", ...message })).toBe(true);
    expect(isToldAbout("STUDENT", { by: "STUDENT", ...message })).toBe(false);
  });

  it("is a cohort's students only for an announcement of the teaching team", () => {
    expect(isToldAbout("STUDENT", { by: "TEAM", announcement: false, inCohort: true })).toBe(false);
    expect(isToldAbout("STUDENT", { by: "TEAM", announcement: true, inCohort: true })).toBe(true);
    // A student who sets the mark on their own message reaches nobody with it.
    expect(isToldAbout("STUDENT", { by: "STUDENT", announcement: true, inCohort: true })).toBe(false);
    expect(isToldAbout("TEAM", { by: "STUDENT", announcement: false, inCohort: true })).toBe(true);
  });

  it("happens at most once in an hour of the clock", () => {
    const at = (time: string) => hoursNoticeKey("c", new Date(`2027-01-10T${time}Z`));
    expect(at("10:01:00")).toBe(at("10:59:59"));
    expect(at("10:59:59")).not.toBe(at("11:00:00"));
  });
});

it("each side opens the chat on its own pages", () => {
  const chat = { id: "c", slug: "studio", kind: "PROJECT" as const };
  expect(chatPath(chat, "STUDENT")).toBe("/learn/messages/c");
  expect(chatPath(chat, "TEAM")).toBe("/mentor/messages/c");
  expect(chatPath({ ...chat, kind: "COHORT" }, "TEAM")).toBe("/studio/studio/messages/c");
});
