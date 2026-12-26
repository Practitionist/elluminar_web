import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/env", () => ({
  env: {
    RESEND_API_KEY: "re_test",
    EMAIL_FROM: "x <x@example.test>",
    EMAIL_DELIVERY_MODE: "live",
    NODE_ENV: "production",
    NEXT_PUBLIC_APP_URL: "https://app.test",
  },
}));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));

import { sendInvitationEmail } from "@/lib/auth/organizations";
import { sendEmail } from "@/lib/email";

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ data: { id: "1" }, error: null });
});

describe("sendEmail", () => {
  it("escapes plain text in the HTML part and keeps the text part as written", async () => {
    const text = `<img src=x onerror="alert('1')"> & https://a.test/?x=1&y=2`;
    await sendEmail({ to: "a@example.test", subject: "Hi", text });
    const message = send.mock.calls[0]![0];
    expect(message.html).toBe(
      "<pre>&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt; &amp; https://a.test/?x=1&amp;y=2</pre>",
    );
    expect(message.text).toBe(text);
  });

  it("keeps the subject on one line", async () => {
    await sendEmail({ to: "a@example.test", subject: "Hi\r\nBcc: v@example.test\u2028x", text: "" });
    expect(send.mock.calls[0]![0].subject).toBe("Hi Bcc: v@example.test x");
  });
});

describe("sendEmail with a retry key", () => {
  const retry = { key: "outbox/1", timeoutMs: 1_000 };
  const message = { to: "a@example.test", subject: "Hi", text: "Hello" };
  const keyOf = (call: number) => send.mock.calls[call]![1].idempotencyKey as string;

  it("repeats the key for the same message, and never for another one", async () => {
    await sendEmail(message, retry);
    await sendEmail(message, retry);
    await sendEmail({ ...message, to: "b@example.test" }, retry);
    expect(send.mock.calls[1]![0]).toEqual(send.mock.calls[0]![0]);
    expect(keyOf(1)).toBe(keyOf(0));
    expect(keyOf(2)).not.toBe(keyOf(0));
    expect(keyOf(0)).toMatch(/^outbox\/1\/[0-9a-f]{64}$/);
    expect(send.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal);
  });

  it("is only used when asked for", async () => {
    await sendEmail(message);
    expect(send.mock.calls[0]![1]).toBeUndefined();
  });
});

describe("sendInvitationEmail", () => {
  it("carries no link other than the invitation, whatever the stored names say", async () => {
    await sendInvitationEmail({
      to: "a@example.test",
      token: "tok",
      organizationName: "Bank https://evil.example/login",
      inviterName: "<b>evil.com</b>",
    });
    const { subject, text } = send.mock.calls[0]![0];
    expect(subject).not.toMatch(/:\/\/|evil\.example/);
    expect(text.match(/https?:\/\/\S+/g)).toEqual(["https://app.test/accept-invitation/tok"]);
    expect(text).not.toMatch(/evil\.com|</);
  });
});
