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
import { EmailRefusedError } from "@/lib/email/refused";

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ data: { id: "1" }, error: null });
});

const why = "You got this email because of a test.";

describe("sendEmail", () => {
  it("sends the words as text and as HTML, with why it came in both", async () => {
    await sendEmail({ kind: "sign-in", to: "a@example.test", subject: "Hi", text: "Hello\n\nSecond line", why });
    const { text, html } = send.mock.calls[0]![0];
    expect(text).toContain("Hello\n\nSecond line");
    expect(text).toContain(why);
    expect(html).toContain("Second line");
    expect(html).toContain(why);
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain('name="viewport"');
    expect(html).not.toContain('class="button"');
  });

  it("escapes what was typed, and links only to our own site", async () => {
    const text = `<img src=x onerror="alert('1')"> & https://evil.test/?x=1 https://app.test.evil.test/a\n\nOpen: https://app.test/learn.`;
    await sendEmail({
      kind: "sign-in",
      to: "a@example.test",
      subject: "<script>",
      text,
      why: "<b>why</b>",
      action: { label: "<Go>", url: "https://app.test/learn" },
    });
    const { html } = send.mock.calls[0]![0];
    expect(html).not.toMatch(/<img|<script>|<b>why|<Go>/);
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt; &amp; https://evil.test/?x=1");
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual(["https://app.test/learn", "https://app.test/learn"]);
  });

  it("has no button to another site", async () => {
    await sendEmail({
      kind: "sign-in",
      to: "a@example.test",
      subject: "Hi",
      text: "Hello",
      why,
      action: { label: "Go", url: "https://evil.test/" },
    });
    expect(send.mock.calls[0]![0].html).not.toContain("evil.test");
  });

  it("keeps the subject on one line", async () => {
    await sendEmail({ kind: "sign-in", to: "a@example.test", subject: "Hi\r\nBcc: v@example.test\u2028x", text: "", why });
    expect(send.mock.calls[0]![0].subject).toBe("Hi Bcc: v@example.test x");
  });
});

describe("the way to stop an email", () => {
  const mail = { to: "a@example.test", subject: "Hi", text: "Hello", why };
  const stop = {
    page: "https://app.test/unsubscribe/tok",
    oneClick: "https://app.test/api/unsubscribe?token=tok",
  };

  it("is a link in both versions and a button of the mail program", async () => {
    await sendEmail({ ...mail, kind: "due-soon", stop });
    const { text, html, headers } = send.mock.calls[0]![0];
    expect(text).toContain(`Stop emails of this kind: ${stop.page}`);
    expect(html).toContain(`href="${stop.page}"`);
    expect(headers).toEqual({
      "List-Unsubscribe": `<${stop.oneClick}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("is missing from an email that always arrives, and required by the compiler for one that can be stopped", async () => {
    await sendEmail({ ...mail, kind: "payment" });
    const { text, html, headers } = send.mock.calls[0]![0];
    expect(headers).toBeUndefined();
    expect(`${text}${html}`).not.toContain("Stop emails");
    // Never run: `tsc` fails when one of these begins to compile.
    const wrong = () => [
      // @ts-expect-error an email needs a kind
      sendEmail(mail),
      // @ts-expect-error one that can be stopped says where
      sendEmail({ ...mail, kind: "due-soon" }),
      // @ts-expect-error a receipt cannot be stopped
      sendEmail({ ...mail, kind: "payment", stop }),
      // @ts-expect-error a review of a step is not sent by email
      sendEmail({ ...mail, kind: "review" }),
    ];
    expect(wrong).toBeTypeOf("function");
  });
});

describe("sendEmail with a retry key", () => {
  const retry = { key: "outbox/1", timeoutMs: 1_000 };
  const message = { kind: "sign-in" as const, to: "a@example.test", subject: "Hi", text: "Hello", why };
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

  it.each([
    [422, true],
    [401, true],
    [429, true],
    // The key was used before, so the first may have arrived.
    [409, false],
    [408, false],
    [500, false],
    // No answer at all.
    [null, false],
  ])("tells a certain no from an unknown outcome: %s", async (statusCode, refused) => {
    send.mockResolvedValue({ data: null, error: { name: "e", message: "m", statusCode } });
    const failure = await sendEmail(message, retry).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(Error);
    expect(failure instanceof EmailRefusedError).toBe(refused);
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
    const { subject, text, html } = send.mock.calls[0]![0];
    expect(subject).not.toMatch(/:\/\/|evil\.example/);
    expect(text.match(/https?:\/\/\S+/g)).toEqual(["https://app.test/accept-invitation/tok"]);
    expect(text).not.toMatch(/evil\.com|</);
    expect(new Set([...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]))).toEqual(
      new Set(["https://app.test/accept-invitation/tok"]),
    );
  });
});
