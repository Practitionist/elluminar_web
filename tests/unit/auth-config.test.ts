import { readFileSync } from "node:fs";

import { getAuthTables } from "better-auth/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The real better-auth configuration over an in-memory database and a scripted Redis. */

type Row = Record<string, unknown>;
const store = vi.hoisted(() => {
  const table = (): Record<string, unknown>[] => [];
  return { user: table(), session: table(), account: table(), verification: table(), twoFactor: table() };
});
const redis = vi.hoisted(() => ({ down: false, counts: new Map<string, number>(), keys: [] as string[] }));
const mail = vi.hoisted(() => 
  vi.fn<(message: { to: string; subject: string; text: string }) => Promise<{ id: string }>>(async () => ({ id: "1" })),
);
const accepted = vi.hoisted(() => vi.fn<(userId: string) => Promise<boolean>>(async () => true));
/** The breached-password service. Empty: no password is listed. */
const breachList = vi.hoisted(() => vi.fn<(url: string, init: RequestInit) => Promise<Response>>());
const sentry = vi.hoisted(() => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

// In the app the Prisma schema's `@default(uuid(7))` fills ids; here better-auth has to.
vi.mock("better-auth", async (original) => {
  const actual = await original<typeof import("better-auth")>();
  return {
    ...actual,
    betterAuth: (options: Row) =>
      actual.betterAuth({
        ...options,
        advanced: { database: { generateId: () => crypto.randomUUID() } },
      }),
  };
});
vi.mock("better-auth/adapters/prisma", async () => {
  const { memoryAdapter } = await import("better-auth/adapters/memory");
  return { prismaAdapter: () => memoryAdapter(store) };
});
vi.mock("better-auth/next-js", () => ({ nextCookies: () => ({ id: "next-cookies" }) }));
vi.mock("@/env", () => ({
  env: {
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    BETTER_AUTH_SECRET: "unit-test-only-0123456789-abcdefghij",
    UPSTASH_REDIS_REST_URL: "https://redis.example",
    UPSTASH_REDIS_REST_TOKEN: "token",
  },
}));
vi.mock("@/lib/db", () => ({ db: { user: { findUnique: async () => null } } }));
vi.mock("@/lib/email", () => ({ sendEmail: mail }));
vi.mock("@sentry/nextjs", () => sentry);
vi.mock("@/lib/consent", () => ({ recordAdultAcceptance: accepted }));
vi.mock("@upstash/redis", () => ({
  Redis: class {
    pipeline() {
      let key = "";
      const steps = {
        incr: (k: string) => ((key = k), steps),
        expire: () => steps,
        exec: async () => {
          if (redis.down) throw new Error("ERR max requests limit exceeded");
          redis.keys.push(key);
          const next = (redis.counts.get(key) ?? 0) + 1;
          redis.counts.set(key, next);
          return [next, 1];
        },
      };
      return steps;
    }
  },
}));

import { auth } from "@/lib/auth";

const PASSWORD = "correct horse battery";
/** What the sign-up form sends with the account details. */
const ADULT = { isAdult: true, acceptTerms: true };
const GOOGLE = { method: "oauth", oauth: { providerId: "google" } } as const;
let caller = 0;

async function call(path: string, body?: Row, headers: Record<string, string> = {}, ip = `203.0.113.${caller}`) {
  return auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "x-forwarded-for": ip,
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    }),
  );
}

const cookiesOf = (response: Response) =>
  response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

async function signedUp(email = "asha@example.test") {
  const response = await call("/sign-up/email", { name: "Asha", email, password: PASSWORD, ...ADULT });
  expect(response.status).toBe(200);
  store.user.at(-1)!.emailVerified = true;
}

const signIn = (email = "asha@example.test", password = PASSWORD) =>
  call("/sign-in/email", { email, password });

async function sessionUser(cookie: string) {
  const response = await call("/get-session", undefined, { cookie });
  return ((await response.json()) as { user: Row } | null)?.user ?? null;
}

beforeEach(() => {
  for (const rows of Object.values(store)) rows.length = 0;
  redis.down = false;
  redis.counts.clear();
  redis.keys.length = 0;
  mail.mockClear();
  accepted.mockClear();
  breachList.mockReset().mockImplementation(async () => new Response(""));
  vi.stubGlobal("fetch", breachList);
  caller += 1;
});

describe("sessions", () => {
  it("are read from the database on every request, so a role change or removal applies at once", async () => {
    await signedUp();
    const cookie = cookiesOf(await signIn());
    expect((await sessionUser(cookie))?.role).toBe("USER");

    store.user[0]!.role = "ADMIN";
    expect((await sessionUser(cookie))?.role).toBe("ADMIN");

    store.session.length = 0;
    expect(await sessionUser(cookie)).toBeNull();
  });

  const YESTERDAY = new Date(Date.now() - 86_400_000);
  const TOMORROW = new Date(Date.now() + 86_400_000);

  it.each([
    ["blocked", { banned: true }],
    ["blocked until a day to come", { banned: true, banExpires: TOMORROW }],
    ["erased", { erasedAt: YESTERDAY }],
  ])("are not there for a person who is %s, in any endpoint", async (_state, columns) => {
    await signedUp();
    const cookie = cookiesOf(await signIn());
    Object.assign(store.user[0]!, columns);

    expect(await sessionUser(cookie)).toBeNull();
    const headers = new Headers({ cookie });
    expect(await auth.api.getSession({ headers, query: { disableRefresh: true } })).toBeNull();
    // What needs a session finds none, over HTTP and from our own actions.
    expect((await call("/update-user", { name: "Asha Rao" }, { cookie })).status).toBe(401);
    expect((await call("/change-password", { currentPassword: PASSWORD, newPassword: "another long password" }, { cookie })).status).toBe(401);
    for (const attempt of [
      () => auth.api.verifyPassword({ body: { password: PASSWORD }, headers }),
      () => auth.api.requestEmailChangeEmailOTP({ body: { newEmail: "new@example.test" }, headers }),
      () => auth.api.changeEmailEmailOTP({ body: { newEmail: "new@example.test", otp: "123456" }, headers }),
      () => auth.api.listSessions({ headers }),
    ]) {
      await expect(attempt()).rejects.toMatchObject({ statusCode: 401 });
    }
    expect(store.user[0]).toMatchObject({ name: "Asha", email: "asha@example.test" });
  });

  it("are not made for a blocked person, who reads at sign-in how to object", async () => {
    await signedUp();
    store.user[0]!.banned = true;
    const response = await signIn();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ message: expect.stringContaining("complaints page") });
    expect(await signIn(undefined, "wrong password").then((r) => r.status)).toBe(401);
    expect(store.session).toHaveLength(0);
  });

  it("go on once a block with an end date is over", async () => {
    await signedUp();
    const cookie = cookiesOf(await signIn());
    Object.assign(store.user[0]!, { banned: true, banExpires: YESTERDAY });
    const user = await sessionUser(cookie);
    expect(user).toMatchObject({ name: "Asha" });
    expect(user).not.toHaveProperty("erasedAt");
  });

  it("never touch Redis, which holds only rate-limit counters", async () => {
    await signedUp();
    await sessionUser(cookiesOf(await signIn()));
    expect(redis.keys.length).toBeGreaterThan(0);
    expect(redis.keys.every((key) => key.startsWith("rl:auth:"))).toBe(true);
    expect(auth.options).not.toHaveProperty("secondaryStorage");
  });

  it("are all ended by a password reset", async () => {
    await signedUp();
    const stolen = cookiesOf(await signIn());
    expect(await sessionUser(stolen)).not.toBeNull();
    await call("/request-password-reset", { email: "asha@example.test", redirectTo: "/reset-password" });
    const link = mail.mock.calls.map(([m]) => m.text).find((t) => t.includes("Reset your password"))!;
    const token = /reset-password\/([^?\s]+)/.exec(link)![1];

    const reset = await call("/reset-password", { newPassword: "another long password", token });
    expect(reset.status).toBe(200);
    expect(await sessionUser(stolen)).toBeNull();
    expect(store.session).toHaveLength(0);
  });
});

describe("the auth rate limit", () => {
  it("holds in Redis", async () => {
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await signIn("nobody@example.test")).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it("does not stop sign-in when Redis is down, and still limits guessing", async () => {
    await signedUp();
    redis.down = true;
    expect((await signIn()).status).toBe(200);
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await signIn(undefined, "wrong password")).status);
    expect(statuses).toEqual([401, 401, 401, 401, 429]);
  });
});

describe("better-auth's own admin endpoints", () => {
  const paths = Object.values(auth.api)
    .map((endpoint) => (endpoint as { path?: string }).path)
    .filter((path): path is string => path?.startsWith("/admin/") ?? false);

  it("are all listed as disabled, those of a newer version included", () => {
    expect(paths.length).toBeGreaterThan(10);
    expect([...paths].sort()).toEqual(
      (auth.options.disabledPaths ?? []).filter((path) => path.startsWith("/admin/")).sort(),
    );
  });

  it("answer 404 to a platform admin and change nothing", async () => {
    await signedUp("staff@example.test");
    store.user[0]!.role = "ADMIN";
    const cookie = cookiesOf(await signIn("staff@example.test"));
    await signedUp();
    const target = store.user[1]!;
    const attempts: Array<[string, Row]> = [
      ["/admin/set-role", { userId: target.id, role: "ADMIN" }],
      ["/admin/set-user-password", { userId: target.id, newPassword: "another long password" }],
      ["/admin/impersonate-user", { userId: target.id }],
      ["/admin/ban-user", { userId: target.id }],
      ["/admin/remove-user", { userId: target.id }],
    ];
    const sessions = store.session.length;
    for (const [path, body] of attempts) {
      // The spellings a router may treat as the same path.
      for (const spelling of [
        path,
        `${path}/`,
        path.replace("/admin/", "/admin//"),
        path.replace("/admin/", "//admin/"),
        path.replace("-", "%2D"),
        path.replace("admin", "%61dmin"),
      ]) {
        caller += 1;
        expect((await call(spelling, body, { cookie })).status, spelling).toBe(404);
      }
    }
    expect(store.user).toHaveLength(2);
    expect(target).toMatchObject({ role: "USER" });
    expect(target.banned ?? false).toBe(false);
    expect(store.session).toHaveLength(sessions);
  });
});

describe("the verification email", () => {
  it("tells someone who did not sign up to ignore it, and carries one code and no link", async () => {
    await signedUp();
    const { subject, text } = mail.mock.calls[0]![0];
    expect(text).toContain("If it was not you, ignore this email");
    expect(text).toContain("Nothing is active until the address is confirmed");
    expect(text.match(/\b\d{6}\b/g)).toHaveLength(1);
    expect(text).not.toMatch(/https?:/);
    // Subjects are logged where mail is not delivered.
    expect(subject).not.toMatch(/\d/);
  });

  it("is true: the account cannot be used before that", async () => {
    await call("/sign-up/email", { name: "A", email: "a@example.test", password: PASSWORD, ...ADULT });
    expect((await signIn("a@example.test")).status).toBe(403);
    expect(store.session).toHaveLength(0);
  });
});

describe("names", () => {
  it("are refused at sign-up with a reason", async () => {
    const response = await call("/sign-up/email", {
      name: "Claim https://evil.example",
      email: "a@example.test",
      password: PASSWORD,
      ...ADULT,
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ message: expect.stringMatching(/web or email/) });
    expect(store.user).toHaveLength(0);
    expect(mail).not.toHaveBeenCalled();
  });

  it("are refused when changed later", async () => {
    await signedUp();
    const cookie = cookiesOf(await signIn());
    expect((await call("/update-user", { name: "evil.com" }, { cookie })).status).toBe(400);
    expect(store.user[0]!.name).toBe("Asha");
    expect((await call("/update-user", { name: "Asha Rao" }, { cookie })).status).toBe(200);
    expect(store.user[0]!.name).toBe("Asha Rao");
  });

  it("from an outside profile are cleaned instead of blocking the sign-in", async () => {
    const context = await auth.$context;
    const user = await context.internalAdapter.createUser(
      { name: "<b>Asha</b> evil.com", email: "g@example.test", emailVerified: true },
      GOOGLE,
    );
    expect(user.name).toBe("bAsha/b evil com");
  });
});

describe("the age question at the sign-up endpoint", () => {
  const signUp = (answers: Row) =>
    call("/sign-up/email", {
      name: "Asha",
      email: "asha@example.test",
      password: PASSWORD,
      ...answers,
    });

  it.each([
    ["no answer", {}],
    ["no", { isAdult: false, acceptTerms: true }],
    ["a yes that is not a boolean", { isAdult: "true", acceptTerms: true }],
    ["terms not accepted", { isAdult: true }],
  ])("refuses %s and stores nothing", async (_label, answers) => {
    const response = await signUp(answers);
    expect(response.status).toBe(400);
    expect(store.user).toHaveLength(0);
    expect(store.account).toHaveLength(0);
    expect(store.verification).toHaveLength(0);
    expect(mail).not.toHaveBeenCalled();
    expect(accepted).not.toHaveBeenCalled();
  });

  it("records nothing yet for a yes, because the address is not proven", async () => {
    expect((await signUp(ADULT)).status).toBe(200);
    expect(store.user).toHaveLength(1);
    expect(accepted).not.toHaveBeenCalled();
  });

  it("cannot be skipped by setting the confirmation directly", async () => {
    await signUp({ ...ADULT, adultConfirmedAt: new Date().toISOString() });
    expect(store.user[0]?.adultConfirmedAt ?? null).toBeNull();
    store.user.length = 0;
    await signedUp();
    const cookie = cookiesOf(await signIn());
    await call("/update-user", { adultConfirmedAt: new Date().toISOString() }, { cookie });
    expect(store.user[0]!.adultConfirmedAt ?? null).toBeNull();
  });

  it("is not asked of an account made another way, which the gate catches", async () => {
    const context = await auth.$context;
    await context.internalAdapter.createUser(
      { name: "Asha", email: "google@example.test", emailVerified: true },
      GOOGLE,
    );
    expect(accepted).not.toHaveBeenCalled();
  });
});

describe("the code that confirms a new address", () => {
  const EMAIL = "asha@example.test";
  const join = (password = PASSWORD) =>
    call("/sign-up/email", { name: "Asha", email: EMAIL, password, ...ADULT });
  const newestCode = () => /\b\d{6}\b/.exec(mail.mock.calls.at(-1)![0].text)![0];
  const wrongCode = () => (newestCode() === "000000" ? "000001" : "000000");
  /** Each call from its own address, so only the limits that follow the account apply. */
  const post = (path: string, body: Row) => {
    caller += 1;
    return call(path, body);
  };
  const confirm = (otp: string, extra: Row = {}) =>
    post("/email-otp/verify-email", { email: EMAIL, otp, password: PASSWORD, ...extra });
  const resend = (extra: Row = {}) =>
    post("/send-verification-email", { email: EMAIL, password: PASSWORD, ...extra });

  it("confirms, signs in, and only then records age and terms", async () => {
    await join();
    const response = await confirm(newestCode(), ADULT);
    expect(response.status).toBe(200);
    expect(store.user[0]!.emailVerified).toBe(true);
    expect((await sessionUser(cookiesOf(response)))?.email).toBe(EMAIL);
    expect(accepted.mock.calls).toEqual([[store.user[0]!.id]]);
  });

  it.each([
    ["no answers", {}],
    ["one answer", { isAdult: true }],
    ["answers that are not booleans", { isAdult: "true", acceptTerms: "true" }],
  ])("records nothing with %s, so the gate asks", async (_label, answers) => {
    await join();
    expect((await confirm(newestCode(), answers)).status).toBe(200);
    expect(accepted).not.toHaveBeenCalled();
  });

  it("still signs in when the record cannot be written, and reports it", async () => {
    await join();
    accepted.mockRejectedValueOnce(new Error("database down"));
    expect((await confirm(newestCode(), ADULT)).status).toBe(200);
    expect(sentry.captureException).toHaveBeenCalled();
  });

  it("works once, is not stored readably, and stops after ten minutes", async () => {
    await join();
    const code = newestCode();
    expect(JSON.stringify(store.verification)).not.toContain(code);
    store.verification[0]!.expiresAt = new Date(Date.now() - 1);
    expect((await confirm(code, ADULT)).status).toBe(400);
    expect(store.session).toHaveLength(0);

    await resend();
    const fresh = store.verification.at(-1)!.expiresAt as Date;
    expect(fresh.getTime() - Date.now()).toBeLessThanOrEqual(10 * 60_000);
    expect((await confirm(newestCode())).status).toBe(200);
    expect((await confirm(newestCode())).status).toBe(400);
    expect(store.session).toHaveLength(1);
  });

  it("stops working after five wrong tries, the right code included", async () => {
    await join();
    for (let i = 0; i < 5; i++) expect((await confirm(wrongCode())).status).toBe(400);
    expect((await confirm(newestCode(), ADULT)).status).toBe(403);
    expect(store.user[0]!.emailVerified).toBe(false);
    expect(accepted).not.toHaveBeenCalled();
  });

  it("replaces the earlier code when a new one is sent", async () => {
    await join();
    const first = newestCode();
    expect((await resend()).status).toBe(200);
    expect(mail).toHaveBeenCalledTimes(2);
    if (first !== newestCode()) expect((await confirm(first)).status).toBe(400);
    expect((await confirm(newestCode())).status).toBe(200);
  });

  it("is sent again five times a day at most, whatever the caller's address", async () => {
    await join();
    for (let i = 0; i < 5; i++) expect((await resend()).status).toBe(200);
    expect((await resend()).status).toBe(429);
    expect(mail).toHaveBeenCalledTimes(6);
    expect(redis.keys.join()).not.toContain(EMAIL);
  }, 15_000);

  it("is limited per caller too", async () => {
    await join();
    const body = { email: EMAIL, otp: "x", password: "not the password" };
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await call("/email-otp/verify-email", body)).status);
    expect(statuses).toEqual([400, 400, 400, 400, 400, 429]);
    caller += 1;
    statuses.length = 0;
    for (let i = 0; i < 4; i++) statuses.push((await call("/send-verification-email", body)).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it("answers the same for an unknown address, a confirmed one and a wrong password", async () => {
    const answers = async () => {
      const verify = await confirm("123456", { password: "not the password" });
      const send = await resend({ password: "not the password" });
      return [verify.status, await verify.json(), send.status, await send.json()];
    };
    const unknown = await answers();
    await join();
    const waiting = await answers();
    // A wrong code with the right password reads the same as well.
    const wrong = await confirm(wrongCode());
    expect([wrong.status, await wrong.json()]).toEqual(waiting.slice(0, 2));
    store.user[0]!.emailVerified = true;
    expect(waiting).toEqual(unknown);
    expect(await answers()).toEqual(unknown);
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it("does not let a stranger who signed up first keep a way in", async () => {
    await join("the stranger's password");
    // The owner signs up too: the same answer, no mail, and the stranger's password stays.
    expect((await join()).status).toBe(200);
    expect(store.user).toHaveLength(1);
    // Even with the code from their inbox, the owner cannot confirm the stranger's account.
    expect((await confirm(newestCode(), ADULT)).status).toBe(400);
    expect(store.user[0]!.emailVerified).toBe(false);

    await post("/request-password-reset", { email: EMAIL, redirectTo: "/reset-password" });
    const token = /reset-password\/([^?\s]+)/.exec(mail.mock.calls.at(-1)![0].text)![1];
    await post("/reset-password", { newPassword: PASSWORD, token });
    await resend();
    expect((await confirm(newestCode(), ADULT)).status).toBe(200);
    expect((await signIn(EMAIL, "the stranger's password")).status).toBe(401);
  });

  it("is the only way: every other endpoint of the plugin and the emailed link are off", async () => {
    const paths = Object.values(auth.api)
      .map((endpoint) => (endpoint as { path?: string }).path)
      .filter((path) => path?.includes("email-otp") && path !== "/email-otp/verify-email");
    expect(paths.length).toBeGreaterThan(5);
    for (const path of [...paths, "/verify-email"]) {
      expect(auth.options.disabledPaths).toContain(path);
    }
    expect((await post("/sign-in/email-otp", { email: EMAIL, otp: "123456" })).status).toBe(404);
  });
});

describe("a new password", () => {
  const join = (password: string) =>
    call("/sign-up/email", { name: "Asha", email: "asha@example.test", password, ...ADULT });
  // SHA-1 of "password12" split where the service splits it.
  const listed = async () => {
    const { createHash } = await import("node:crypto");
    const sha1 = createHash("sha1").update("password12").digest("hex").toUpperCase();
    breachList.mockImplementation(async () => new Response(`${sha1.slice(5)}:42\r\n${"0".repeat(35)}:0`));
    return sha1;
  };

  it("needs ten characters, without asking the service about a shorter one", async () => {
    const response = await join("ninechars");
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ message: expect.stringMatching(/at least 10/) });
    expect(store.user).toHaveLength(0);
    expect(breachList).not.toHaveBeenCalled();
    expect((await join("tenletters")).status).toBe(200);
  });

  it("is refused at sign-up when breached, and only a hash prefix is sent", async () => {
    const sha1 = await listed();
    const response = await join("password12");
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ message: expect.stringMatching(/data breach/) });
    expect(store.user).toHaveLength(0);
    expect(breachList.mock.calls.map(([url]) => url)).toEqual([
      `https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`,
    ]);
  });

  it("is checked at a reset without using up the link, and at a change", async () => {
    await signedUp();
    const cookie = cookiesOf(await signIn());
    await listed();
    const change = { currentPassword: PASSWORD, newPassword: "password12" };
    expect((await call("/change-password", change, { cookie })).status).toBe(400);

    await call("/request-password-reset", { email: "asha@example.test", redirectTo: "/reset-password" });
    const token = /reset-password\/([^?\s]+)/.exec(mail.mock.calls.at(-1)![0].text)![1];
    expect((await call("/reset-password", { newPassword: "password12", token })).status).toBe(400);
    expect((await call("/reset-password", { newPassword: "another long password", token })).status).toBe(200);
  });

  it.each([
    ["unreachable", async () => Promise.reject(new TypeError("fetch failed"))],
    ["answering with an error", async () => new Response("", { status: 503 })],
  ])("is let through when the service is %s", async (_label, answer) => {
    breachList.mockImplementation(answer);
    expect((await join("password12")).status).toBe(200);
  });

  it("does not wait for a service that hangs", async () => {
    breachList.mockImplementation(
      (_url, { signal }) => new Promise((_, reject) => (signal!.onabort = () => reject(signal!.reason))),
    );
    const started = Date.now();
    expect((await join("password12")).status).toBe(200);
    expect(Date.now() - started).toBeLessThan(4000);
  }, 15_000);

  it("does not affect sign-in with an older, shorter one", async () => {
    await signedUp();
    const { password } = await auth.$context;
    store.account[0]!.password = await password.hash("eight888");
    breachList.mockClear();
    expect((await signIn(undefined, "eight888")).status).toBe(200);
    expect(breachList).not.toHaveBeenCalled();
  });
});

describe("the database schema", () => {
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  const tables = Object.values(getAuthTables(auth.options));

  it.each(tables.map((table) => [table.modelName, table] as const))(
    "has every %s field better-auth uses, and asks for none it does not write",
    (modelName, table) => {
      const model = modelName.charAt(0).toUpperCase() + modelName.slice(1);
      const block = new RegExp(`^model ${model} \\{\\n([\\s\\S]*?)^\\}`, "m").exec(schema)![1]!;
      const columns = new Map(
        [...block.matchAll(/^ {2}(\w+)\s+(String|Boolean|Int|DateTime|PlatformRole)(\??)(.*)$/gm)].map(
          ([, name, type, optional, rest]) => [name, { type, optional: optional === "?", rest }] as const,
        ),
      );
      const TYPES: Record<string, string> = { string: "String", boolean: "Boolean", number: "Int", date: "DateTime" };
      const written = new Map(
        Object.entries(table.fields).map(([key, field]) => [field.fieldName ?? key, field]),
      );
      for (const [name, field] of written) {
        const column = columns.get(name);
        expect(column, `${model}.${name}`).toBeDefined();
        if (name !== "role") expect(column!.type, `${model}.${name}`).toBe(TYPES[String(field.type)]);
      }
      for (const [name, column] of columns) {
        const filled = column.optional || /@default|@updatedAt/.test(column.rest!);
        expect(filled || written.get(name)?.required === true, `${model}.${name}`).toBe(true);
      }
    },
  );
});
