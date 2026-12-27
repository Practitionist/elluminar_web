import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createMany: vi.fn<(query: unknown) => Promise<{ count: number }>>(async () => ({ count: 1 })),
  deleteMany: vi.fn<(query: unknown) => Promise<{ count: number }>>(async () => ({ count: 1 })),
  askAgain: vi.fn(async () => ({ count: 1 })),
  withdraw: vi.fn<(input: unknown) => Promise<boolean>>(async () => true),
}));
vi.mock("@/lib/db", () => ({
  db: {
    noticePreference: { createMany: mocks.createMany, deleteMany: mocks.deleteMany },
    outboxEmail: { updateMany: mocks.askAgain },
  },
}));
vi.mock("@/lib/consent", () => ({ withdrawConsent: mocks.withdraw, consentedUserIds: vi.fn() }));

import { GET, POST } from "@/app/api/unsubscribe/route";
import { NOTICE_KINDS, type NoticeKind, isStoppableEmail } from "@/lib/notices/kinds";
import { readStopToken, stopLinks, stopToken } from "@/lib/notices/stop-links";

const userId = "01890000-0000-7000-8000-000000000001";
const other = "01890000-0000-7000-8000-000000000002";
const token = stopToken({ userId, kind: "due-soon" });
const swap = (part: number, value: string) => token.split(".").with(part, value).join(".");

beforeEach(() => vi.clearAllMocks());

describe("the link that stops an email", () => {
  it("names one person and one kind, and works for no other", () => {
    expect(readStopToken(token)).toEqual({ userId, kind: "due-soon" });
    for (const forged of [
      swap(0, other),
      swap(1, "chat-message"),
      swap(2, "x"),
      `${token}x`,
      `${token}.x`,
      token.split(".").slice(0, 2).join("."),
      "",
    ]) {
      expect(readStopToken(forged), forged).toBeNull();
    }
  });

  it("does not exist for what always arrives, even with a right signature", () => {
    for (const kind of Object.keys(NOTICE_KINDS) as NoticeKind[]) {
      const made = stopToken({ userId, kind: kind as "due-soon" });
      expect(readStopToken(made) !== null, kind).toBe(isStoppableEmail(kind));
    }
  });
});

describe("pressing it", () => {
  const { oneClick } = stopLinks({ userId, kind: "due-soon" });
  const form = (value: string) =>
    POST(
      new Request("http://localhost/api/unsubscribe", {
        method: "POST",
        body: new URLSearchParams({ token: value }),
      }),
    );
  const stored = {
    data: { userId, kind: "due-soon", channel: "EMAIL", enabled: false, changedFrom: "EMAIL_LINK" },
    skipDuplicates: true,
  };

  it("does nothing when a link scanner only opens it", async () => {
    const answer = await GET(new Request(oneClick));
    expect([answer.status, answer.headers.get("location")]).toEqual([303, `/unsubscribe/${token}`]);
    expect(mocks.createMany).not.toHaveBeenCalled();
  });

  it("stops that kind from the page, and then shows where all choices are", async () => {
    const answer = await form(token);
    expect([answer.status, answer.headers.get("location")]).toEqual([303, "/unsubscribe/stopped"]);
    expect(mocks.createMany.mock.calls).toEqual([[stored]]);
  });

  it("stops it from the mail program's own button, without a redirect", async () => {
    const answer = await POST(
      new Request(oneClick, { method: "POST", body: new URLSearchParams({ "List-Unsubscribe": "One-Click" }) }),
    );
    expect(answer.status).toBe(200);
    expect(mocks.createMany.mock.calls).toEqual([[stored]]);
  });

  it("does nothing with a changed signature", async () => {
    expect((await form(swap(0, other))).status).toBe(400);
    expect((await POST(new Request(`${oneClick}x`, { method: "POST" }))).status).toBe(400);
    expect(mocks.createMany).not.toHaveBeenCalled();
    expect(mocks.withdraw).not.toHaveBeenCalled();
  });

  it("ends the daily summary, and what waited for it is looked at again", async () => {
    expect((await form(stopToken({ userId, kind: "daily-summary" }))).status).toBe(303);
    expect(mocks.deleteMany).toHaveBeenCalledWith({ where: { userId, kind: "daily-summary", channel: "EMAIL" } });
    expect(mocks.createMany).not.toHaveBeenCalled();
    expect(mocks.askAgain).toHaveBeenCalledOnce();
  });

  it("takes back the consent for news and offers", async () => {
    expect((await form(stopToken({ userId, kind: "news" }))).status).toBe(303);
    expect(mocks.withdraw).toHaveBeenCalledWith({ userId, purpose: "MARKETING_EMAIL" });
    expect(mocks.createMany).not.toHaveBeenCalled();
  });
});
