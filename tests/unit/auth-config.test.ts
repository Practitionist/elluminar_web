import { beforeEach, describe, expect, it, vi } from "vitest";

/** The real better-auth configuration over an in-memory database and a scripted Redis. */

type Row = Record<string, unknown>;
const store = vi.hoisted(() => {
  const table = (): Record<string, unknown>[] => [];
  return { user: table(), session: table(), account: table(), verification: table(), twoFactor: table() };
});
const redis = vi.hoisted(() => ({ down: false, counts: new Map<string, number>(), keys: [] as string[] }));
const mail = vi.hoisted(() => 
  vi.fn<(message: { to: string; text: string }) => Promise<{ id: string }>>(async () => ({ id: "1" })),
);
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
  const response = await call("/sign-up/email", { name: "Asha", email, password: PASSWORD });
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

describe("names", () => {
  it("are refused at sign-up with a reason", async () => {
    const response = await call("/sign-up/email", {
      name: "Claim https://evil.example",
      email: "a@example.test",
      password: PASSWORD,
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
    const user = await context.internalAdapter.createUser({
      name: "<b>Asha</b> evil.com",
      email: "g@example.test",
      emailVerified: true,
    });
    expect(user.name).toBe("bAsha/b evil com");
  });
});
