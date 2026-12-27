import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/actions/chat", () => ({}));
vi.mock("@/lib/chat/access", () => ({ projectChatLink: vi.fn(async () => link.value) }));
const link = vi.hoisted(() => ({ value: null as { open: boolean; href: string | null } | null }));

import { ChatList, ChatView, ProjectChatCard } from "@/components/chat/chat-page";
import { MessageText } from "@/components/chat/message-text";

import { renderPage, textOf } from "../support/render";

/** What the chat pages show before anything has loaded, when there is nothing, and of a hostile message. */

const chat = {
  chatId: "0193f7a0-0000-7000-8000-000000000001",
  title: "Search engine",
  kind: "PROJECT" as const,
  organizationSlug: "studio",
  open: true,
  me: { userId: "s", side: "STUDENT" as const },
  people: [
    { userId: "s", name: "Asha", side: "STUDENT" as const },
    { userId: "m", name: "Ravi", side: "TEAM" as const },
  ],
  blocked: [],
  muted: false,
};
const view = (change: Partial<typeof chat> = {}) =>
  renderPage(createElement(ChatView, { chat: { ...chat, ...change }, back: { href: "/learn/messages", label: "Messages" } }));

describe("a chat's page", () => {
  it("shows that it is loading, and that messages are no review", async () => {
    const html = await view();
    expect(html).toContain('aria-label="Loading messages"');
    expect(textOf(html)).toContain("Messages don't count as a review");
    expect(html).toContain('aria-label="Your message"');
    expect(html).not.toContain("Announcement");
  });

  it("has no place to write once it is closed", async () => {
    const html = await view({ open: false });
    expect(html).not.toContain('aria-label="Your message"');
    expect(textOf(html)).toContain("This chat is closed. You can still read it.");
  });
});

it("a message can bring no HTML with it", async () => {
  const html = await renderPage(
    createElement(MessageText, { body: '<img src=x onerror="alert(1)"> https://example.com/"onclick="x' }),
  );
  expect(html).not.toContain("<img");
  expect(html).not.toMatch(/<a[^>]*onclick/);
  expect(html).toMatch(/<a [^>]*rel="noopener noreferrer nofollow"/);
});

it("a list without chats says when one appears", async () => {
  expect(textOf(await renderPage(createElement(ChatList, { chats: [], empty: "No chats yet." })))).toBe("No chats yet.");
});

it("a project's page has no trace of chat while it is off", async () => {
  const card = () => renderPage(createElement(ProjectChatCard, { projectRunId: "r", userId: "s" }));
  expect(await card()).toBe("");
  link.value = { open: true, href: "/learn/messages/c" };
  expect(await card()).toContain('href="/learn/messages/c"');
});
