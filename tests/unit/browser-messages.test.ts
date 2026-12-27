import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateVAPIDKeys } from "web-push";

const env = vi.hoisted(() => ({
  NEXT_PUBLIC_APP_URL: "https://site.test",
  WEB_PUSH_PUBLIC_KEY: "",
  WEB_PUSH_PRIVATE_KEY: "",
}));
vi.mock("@/env", () => ({ env }));

import manifest from "@/app/manifest";
import { isPushEndpoint, subscriptionSchema } from "@/lib/browser-messages/endpoints";
import { push } from "@/lib/browser-messages/push";
import { BROWSER_WORDS } from "@/lib/browser-messages/words";
import { isBrowserKind, NOTICE_KINDS } from "@/lib/notices/kinds";

import nextConfig from "../../next.config";

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc";

describe("where a message may be sent", () => {
  it.each([
    ENDPOINT,
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-pn1p.notify.windows.com/w/?token=abc",
    "https://web.push.apple.com/abc",
  ])("to a browser's push service: %s", (url) => expect(isPushEndpoint(url)).toBe(true));

  it.each([
    "http://fcm.googleapis.com/x",
    "https://fcm.googleapis.com:8443/x",
    "https://user:pw@fcm.googleapis.com/x",
    "https://fcm.googleapis.com@127.0.0.1/x",
    "https://fcm.googleapis.com.evil.test/x",
    "https://evilpush.apple.com/x",
    "https://push.apple.com.evil.test/x",
    "https://127.0.0.1/x",
    "https://[::1]/x",
    "https://2130706433/x",
    "https://169.254.169.254/latest/meta-data",
    "https://10.0.0.1/x",
    "https://localhost/x",
    "https://db.internal/x",
    "https://storage.googleapis.com/x",
    "file:///etc/passwd",
    "",
    "nonsense",
    `${ENDPOINT}${"x".repeat(1_000)}`,
  ])("and nowhere else: %s", (url) => expect(isPushEndpoint(url)).toBe(false));

  it("with keys of the right shape", () => {
    const good = {
      endpoint: ENDPOINT,
      p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    };
    expect(subscriptionSchema.safeParse(good).success).toBe(true);
    for (const bad of [{ p256dh: good.auth }, { auth: "" }, { p256dh: randomBytes(65).fill(1).toString("base64url") }]) {
      expect(subscriptionSchema.safeParse({ ...good, ...bad }).success).toBe(false);
    }
  });
});

describe("handing a message to the push service", () => {
  const browser = createECDH("prime256v1");
  browser.generateKeys();
  const secret = randomBytes(16);
  const target = {
    endpoint: ENDPOINT,
    p256dh: browser.getPublicKey("base64url"),
    auth: secret.toString("base64url"),
  };
  const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  const send = () => push(target, "You have a new message.", { usefulForSeconds: 90.7, urgent: true });

  beforeEach(() => {
    const { publicKey, privateKey } = generateVAPIDKeys();
    Object.assign(env, { WEB_PUSH_PUBLIC_KEY: publicKey, WEB_PUSH_PRIVATE_KEY: privateKey });
    fetched.mockReset().mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetched);
  });

  /** What the browser does with it (RFC 8291). */
  function open(body: Buffer): string {
    const [salt, sender, cipher] = [body.subarray(0, 16), body.subarray(21, 21 + body[20]!), body.subarray(21 + body[20]!)];
    const derive = (key: Buffer, by: Buffer, info: Buffer, length: number) =>
      Buffer.from(hkdfSync("sha256", key, by, info, length));
    const info = Buffer.concat([Buffer.from("WebPush: info\0"), browser.getPublicKey(), sender]);
    const shared = derive(browser.computeSecret(sender), secret, info, 32);
    const key = derive(shared, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
    const nonce = derive(shared, salt, Buffer.from("Content-Encoding: nonce\0"), 12);
    const decipher = createDecipheriv("aes-128-gcm", key, nonce);
    decipher.setAuthTag(cipher.subarray(-16));
    const plain = Buffer.concat([decipher.update(cipher.subarray(0, -16)), decipher.final()]);
    return plain.subarray(0, plain.lastIndexOf(2)).toString();
  }

  it("encrypts it so that only the browser reads it, and signs it with our key", async () => {
    expect(await send()).toBe("sent");
    const [url, init] = fetched.mock.calls[0]!;
    expect(url).toBe(ENDPOINT);
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    const headers = new Headers(init.headers);
    expect([headers.get("ttl"), headers.get("urgency"), headers.get("content-encoding")]).toEqual(["90", "high", "aes128gcm"]);
    const authorization = headers.get("authorization")!;
    expect(authorization).toContain(env.WEB_PUSH_PUBLIC_KEY);
    expect(authorization).not.toContain(env.WEB_PUSH_PRIVATE_KEY);
    const claims = JSON.parse(Buffer.from(authorization.split(".")[1]!, "base64url").toString()) as object;
    expect(claims).toMatchObject({ aud: "https://fcm.googleapis.com", sub: "https://site.test" });
    const body = Buffer.from(init.body as Uint8Array);
    expect(body.toString()).not.toContain("message");
    expect(open(body)).toBe("You have a new message.");
  });

  it.each([
    [200, "sent"],
    [404, "gone"],
    [410, "gone"],
    [429, "later"],
    [500, "later"],
    [503, "later"],
    [302, "refused"],
    [400, "refused"],
    [403, "refused"],
    [413, "refused"],
  ])("answer %i means %s", async (status, answer) => {
    fetched.mockResolvedValue(new Response(null, { status, headers: { location: "https://127.0.0.1/" } }));
    expect(await send()).toBe(answer);
    expect(fetched).toHaveBeenCalledOnce();
  });

  it("is tried later when the service can't be reached, and never sent to an address that slipped in", async () => {
    fetched.mockRejectedValue(new TypeError("network"));
    expect(await send()).toBe("later");
    fetched.mockClear();
    expect(await push({ ...target, endpoint: "https://10.0.0.1/x" }, "x", { usefulForSeconds: 1, urgent: false })).toBe("refused");
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("the script in the browser", () => {
  const source = readFileSync("public/sw.js", "utf8");
  type Handler = (event: Record<string, unknown>) => void;
  function start() {
    const handlers: Record<string, Handler> = {};
    const show = vi.fn();
    const openWindow = vi.fn();
    runInNewContext(source, {
      URL,
      self: {
        location: { origin: "https://site.test" },
        addEventListener: (name: string, handler: Handler) => void (handlers[name] = handler),
        registration: { showNotification: show },
        clients: { openWindow },
      },
    });
    const waitUntil = vi.fn();
    return {
      handlers,
      show,
      push: (json: () => unknown) => handlers.push!({ data: { json }, waitUntil }),
      click(path: unknown) {
        handlers.notificationclick!({ notification: { close: vi.fn(), data: { path } }, waitUntil });
        return openWindow.mock.lastCall![0] as string;
      },
    };
  }

  it("listens to a message and a click, and to no request", () => {
    expect(Object.keys(start().handlers)).toEqual(["push", "notificationclick"]);
    expect(source).not.toMatch(/caches|importScripts|fetch\(/);
  });

  it("shows what came, and something for a message it can't read", () => {
    const { push: arrive, show } = start();
    arrive(() => ({ title: "Site", body: "You have a new message.", path: "/learn", tag: "1" }));
    expect(show).toHaveBeenLastCalledWith("Site", expect.objectContaining({ body: "You have a new message.", tag: "1" }));
    arrive(() => {
      throw new SyntaxError();
    });
    expect(show).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["/learn/projects/1", "https://site.test/learn/projects/1"],
    ["https://evil.test/x", "https://site.test/learn/notifications"],
    ["//evil.test/x", "https://site.test/learn/notifications"],
    ["/\\evil.test", "https://site.test/learn/notifications"],
    ["javascript:alert(1)", "https://site.test/learn/notifications"],
    ["https://", "https://site.test/learn/notifications"],
  ])("a click on %s opens %s", (path, opened) => expect(start().click(path)).toBe(opened));
});

describe("what a message says", () => {
  it("is fixed for each kind, short, and without a number or an amount", () => {
    expect(Object.keys(BROWSER_WORDS).sort()).toEqual(Object.keys(NOTICE_KINDS).filter(isBrowserKind).sort());
    for (const words of Object.values(BROWSER_WORDS)) {
      expect(words.length).toBeLessThan(80);
      expect(words).not.toMatch(/\d|₹|passed|failed/i);
    }
  });

  it("is not about codes, money, rights or offers", () => {
    for (const kind of ["sign-in", "payment", "case", "news"]) expect(isBrowserKind(kind), kind).toBe(false);
  });
});

describe("what the site allows for it", () => {
  type Rule = { source: string; headers: Array<{ key: string; value: string }> };

  it("a script that may load nothing and is not kept, and the policy of all pages as it was", async () => {
    const rules = await (nextConfig as unknown as { headers: () => Promise<Rule[]> }).headers();
    const own = rules.find((rule) => rule.source === "/sw.js")!;
    expect(Object.fromEntries(own.headers.map((h) => [h.key, h.value]))).toEqual({
      "Content-Security-Policy": "default-src 'none'",
      "Cache-Control": "no-cache",
    });
    // The later rule wins for the same header.
    expect(rules.indexOf(own)).toBeGreaterThan(rules.findIndex((rule) => rule.source === "/(.*)"));
    const csp = rules[0]!.headers.find((h) => h.key === "Content-Security-Policy")!.value;
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).not.toMatch(/fcm|mozilla|push\.apple|notify\.windows/);
  });

  it("a site for the home screen of a phone, as an iPhone wants it", () => {
    expect(manifest()).toMatchObject({ display: "standalone", start_url: "/learn", scope: "/" });
  });
});
