import { describe, expect, it } from "vitest";

import { mergeMessages, type RoomMessage } from "@/lib/chat/client";
import { parseMessage, sharesContact } from "@/lib/chat/text";

/** How the page reads a message: code, links, the contact hint, and the order of what arrives. */

describe("a message as parts", () => {
  it("finds code blocks, code in a line and links", () => {
    expect(parseMessage("Try `npm test`:\n```ts\nconst a = 1;\n```\nSee https://example.com/a?b=1.")).toEqual([
      { kind: "text", text: "Try " },
      { kind: "code", text: "npm test" },
      { kind: "text", text: ":\n" },
      { kind: "block", text: "const a = 1;" },
      { kind: "text", text: "\nSee " },
      { kind: "link", text: "https://example.com/a?b=1" },
      { kind: "text", text: "." },
    ]);
  });

  it("makes a link of nothing but web addresses, and none inside code", () => {
    for (const body of ["javascript:alert(1)", "data:text/html,x", "```\nhttps://example.com\n```", "`https://a.test`"]) {
      expect(parseMessage(body).some((p) => p.kind === "link"), body).toBe(false);
    }
  });

  it("keeps an unfinished code block and an empty message", () => {
    expect(parseMessage("```\nstill typing")).toEqual([{ kind: "block", text: "still typing" }]);
    expect(parseMessage("")).toEqual([]);
  });

  it("loses no character of a plain text", () => {
    const body = "a < b && c > d <script>alert(1)</script> ` one tick";
    expect(parseMessage(body).map((p) => p.text).join("")).toBe(body);
  });
});

describe("the contact hint", () => {
  it.each([
    "call me on 9876543210",
    "+91 98765 43210",
    "my number: 098765-43210",
    "+44 7911 123456",
    "write to me at someone@example.com",
    "https://wa.me/919876543210",
    "join t.me/mygroup",
  ])("shows for %s", (body) => expect(sharesContact(body)).toBe(true));

  it.each([
    "The run took 1234567 ms and 0.9876543210 of the memory",
    "git clone git@github.com:someone/repo.git",
    "`const id = 9876543210`",
    "```\ncurl -u me@example.com\n```",
    "See https://developer.mozilla.org/en-US/docs/Web",
    "Due on 2027-01-10 at 10:00",
  ])("stays away for %s", (body) => expect(sharesContact(body)).toBe(false));
});

describe("messages as they arrive", () => {
  const message = (ref: string, sentAt: number, extra: Partial<RoomMessage> = {}): RoomMessage => ({
    ref,
    sentAt,
    authorId: "a",
    body: ref,
    announcement: false,
    deleted: false,
    ...extra,
  });

  it("are shown once each, in the order they were sent", () => {
    const shown = mergeMessages([message("b", 2)], [message("c", 3), message("a", 1), message("b", 2)]);
    expect(shown.map((m) => m.ref)).toEqual(["a", "b", "c"]);
  });

  it("stay deleted when an older copy comes later", () => {
    const deleted = mergeMessages([], [message("a", 1, { deleted: true })]);
    expect(mergeMessages(deleted, [message("a", 1)])).toEqual([message("a", 1, { deleted: true, body: "" })]);
  });
});
