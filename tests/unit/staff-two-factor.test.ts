import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { totpFor } from "../../scripts/ci/totp";

/**
 * Staff two-factor from end to end: the real better-auth configuration, guards and actions over an
 * in-memory database. tests/integration/staff-two-factor.test.ts repeats the main path on Postgres.
 */

type Row = Record<string, unknown>;
const store = vi.hoisted(() => {
  const table = (): Record<string, unknown>[] => [];
  return {
    user: table(),
    session: table(),
    account: table(),
    verification: table(),
    twoFactor: table(),
    auditLog: table(),
  };
});
const request = vi.hoisted(() => ({ headers: new Headers() }));
const reported = vi.hoisted(() => vi.fn());

vi.mock("better-auth", async (original) => {
  const actual = await original<typeof import("better-auth")>();
  return {
    ...actual,
    betterAuth: (options: Row) =>
      actual.betterAuth({ ...options, advanced: { database: { generateId: () => crypto.randomUUID() } } }),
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
    GOOGLE_CLIENT_ID: "google-client",
    GOOGLE_CLIENT_SECRET: "google-secret",
  },
}));
vi.mock("@/lib/db", () => {
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([key, want]) =>
      want && typeof want === "object" && "gt" in want
        ? (row[key] as Date) > (want.gt as Date)
        : row[key] === want,
    );
  // Read through `store` each time: the memory adapter replaces its arrays.
  const model = (name: keyof typeof store) => ({
    findFirst: async ({ where }: { where: Row }) => store[name].find((r) => matches(r, where)) ?? null,
    findUnique: async ({ where }: { where: Row }) => store[name].find((r) => matches(r, where)) ?? null,
    create: async ({ data }: { data: Row }) => void store[name].push({ id: crypto.randomUUID(), ...data }),
    update: async ({ where, data }: { where: Row; data: Row }) =>
      void Object.assign(store[name].find((r) => matches(r, where))!, data),
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const found = store[name].filter((r) => matches(r, where));
      for (const row of found) Object.assign(row, data);
      return { count: found.length };
    },
    deleteMany: async ({ where }: { where: Row }) => {
      const kept = store[name].filter((r) => !matches(r, where));
      const count = store[name].length - kept.length;
      store[name] = kept;
      return { count };
    },
  });
  const db: Row = Object.fromEntries(
    (Object.keys(store) as Array<keyof typeof store>).map((name) => [name, model(name)]),
  );
  db.$transaction = async (work: (tx: Row) => unknown) => work(db);
  return { db };
});
vi.mock("@/lib/enterprise/roster", () => ({ activateSeatsForUser: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => ({ id: "1" })) }));
vi.mock("@/lib/consent", () => ({ recordAdultAcceptance: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({
  captureException: reported,
  captureMessage: reported,
  setUser: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

import { replaceBackupCodes, turnOffTwoFactor } from "@/actions/two-factor";
import { auth } from "@/lib/auth";
import { getSession, requirePlatformAdmin, requireUser } from "@/lib/auth/session";
import { UNUSED_TWO_FACTOR_ENDPOINTS } from "@/lib/auth/two-factor";
import { adminActionClient, authActionClient } from "@/lib/safe-action";

const PASSWORD = "correct horse battery";
const EMAIL = "staff@example.test";
const adminAction = adminActionClient.action(async () => "done");
const anyAction = authActionClient.action(async () => "done");
let caller = 0;

/** One browser: keeps its cookies, and every call comes from a new address. */
function browser() {
  const jar = new Map<string, string>();
  const cookie = () => [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  const post = async (path: string, body: Row = {}) => {
    const response = await auth.handler(
      new Request(`http://localhost:3000/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          "x-forwarded-for": `203.0.${caller >> 8}.${caller++ & 255}`,
          cookie: cookie(),
        },
        body: JSON.stringify(body),
      }),
    );
    for (const set of response.headers.getSetCookie()) {
      const [pair, ...attributes] = set.split("; ");
      const at = pair!.indexOf("=");
      if (attributes.some((a) => a.toLowerCase() === "max-age=0")) jar.delete(pair!.slice(0, at));
      else jar.set(pair!.slice(0, at), pair!.slice(at + 1));
    }
    return { status: response.status, body: (await response.json().catch(() => null)) as Row | null };
  };
  return {
    jar,
    post,
    signIn: () => post("/sign-in/email", { email: EMAIL, password: PASSWORD }),
    /** Runs a guard or an action as this browser. */
    as: async <T>(work: () => Promise<T>) => {
      request.headers = new Headers({ cookie: cookie(), "x-next-path": "/admin/refunds" });
      return work();
    },
    /** What the Google callback does: a new session, with no question about a second factor. */
    signInWithGoogle: async () => {
      const { internalAdapter, secret, authCookies } = await auth.$context;
      const session = await internalAdapter.createSession(store.user[0]!.id as string);
      const { makeSignature } = await import("better-auth/crypto");
      const signature = await makeSignature(session.token, secret);
      jar.set(authCookies.sessionToken.name, encodeURIComponent(`${session.token}.${signature}`));
      return session;
    },
  };
}
type Browser = ReturnType<typeof browser>;

const adminPage = (b: Browser) => b.as(requirePlatformAdmin);
const CODE_PAGE = `REDIRECT:/two-factor?next=${encodeURIComponent("/admin/refunds")}`;
const SETUP_PAGE = "REDIRECT:/two-factor/setup";

async function account(role = "ADMIN") {
  await browser().post("/sign-up/email", {
    name: "Asha",
    email: EMAIL,
    password: PASSWORD,
    isAdult: true,
    acceptTerms: true,
  });
  Object.assign(store.user[0]!, { emailVerified: true, adultConfirmedAt: new Date(), role });
}

/** A staff member who has just set two-factor up, in the browser returned. */
async function enrolled() {
  await account();
  const b = browser();
  await b.signIn();
  const { body } = await b.post("/two-factor/enable", { password: PASSWORD });
  const { totpURI: uri, backupCodes } = body as { totpURI: string; backupCodes: string[] };
  const verified = await b.post("/two-factor/verify-totp", { code: totpFor(uri) });
  expect(verified.status).toBe(200);
  return { b, uri, backupCodes };
}

const wrong = (uri: string) => (totpFor(uri) === "000000" ? "111111" : "000000");

beforeEach(() => {
  for (const rows of Object.values(store)) rows.length = 0;
  reported.mockClear();
  vi.stubGlobal("fetch", async () => new Response(""));
});

describe("staff without two-factor", () => {
  it.each(["ADMIN", "SUPPORT"])("%s has no staff power, and is sent to set it up", async (role) => {
    await account(role);
    const b = browser();
    await b.signIn();
    const session = await b.as(getSession);
    expect(session).toMatchObject({ user: { role: "USER" }, staff: { role, missing: "setup" } });
    if (role === "ADMIN") {
      await expect(adminPage(b)).rejects.toThrow(SETUP_PAGE);
      expect((await b.as(adminAction))?.serverError).toMatch(/two-factor/);
    }
    await expect(b.as(requireUser)).resolves.toBeTruthy();
    expect((await b.as(anyAction))?.data).toBe("done");
    expect((await b.post("/sign-out")).status).toBe(200);
  });

  it("does not count a set-up that was never confirmed, nor its backup codes", async () => {
    await account();
    const b = browser();
    await b.signIn();
    const { body } = await b.post("/two-factor/enable", { password: PASSWORD });
    const [code] = (body as { backupCodes: string[] }).backupCodes;
    await b.post("/two-factor/verify-backup-code", { code });
    await expect(adminPage(b)).rejects.toThrow(SETUP_PAGE);
  });

  it("sets it up with one code, which counts for that session and is audited", async () => {
    const { b, backupCodes } = await enrolled();
    expect((await adminPage(b)).user.role).toBe("ADMIN");
    expect((await b.as(adminAction))?.data).toBe("done");
    expect(new Set(backupCodes).size).toBe(10);
    expect(store.auditLog.map((row) => row.action)).toEqual(["user.two_factor.enabled"]);
  });

  it("needs the password, when the account has one, and a recent sign-in", async () => {
    await account();
    const b = browser();
    await b.signIn();
    expect((await b.post("/two-factor/enable", {})).status).toBe(400);
    expect((await b.post("/two-factor/enable", { password: "not it at all" })).status).toBe(400);
    store.session[0]!.createdAt = new Date(Date.now() - 16 * 60_000);
    expect((await b.post("/two-factor/enable", { password: PASSWORD })).status).toBe(403);
    expect(store.twoFactor).toHaveLength(0);
  });
});

describe("a learner", () => {
  it("cannot set it up, so nobody arrives at a promotion with an authenticator in place", async () => {
    await account("USER");
    const b = browser();
    await b.signIn();
    expect((await b.post("/two-factor/enable", { password: PASSWORD })).status).toBe(403);
    expect(await b.as(getSession)).toMatchObject({ user: { role: "USER" }, staff: null });

    store.user[0]!.role = "ADMIN";
    await expect(adminPage(b)).rejects.toThrow(SETUP_PAGE);
  });
});

describe("a session that has not passed", () => {
  it("does not come out of a password sign-in without a code", async () => {
    const { uri } = await enrolled();
    const b = browser();
    expect((await b.signIn()).body).toMatchObject({ twoFactorRedirect: true });
    expect(await b.as(getSession)).toBeNull();
    expect((await b.post("/two-factor/verify-totp", { code: wrong(uri) })).status).toBe(401);
    expect(await b.as(getSession)).toBeNull();
    expect((await b.post("/two-factor/verify-totp", { code: totpFor(uri) })).status).toBe(200);
    expect((await adminPage(b)).user.role).toBe("ADMIN");
  });

  it("is asked for a code after Google, and keeps the rest of the site meanwhile", async () => {
    const { uri } = await enrolled();
    const b = browser();
    await b.signInWithGoogle();
    await expect(adminPage(b)).rejects.toThrow(CODE_PAGE);
    expect((await b.as(adminAction))?.serverError).toMatch(/two-factor/);
    expect((await b.as(anyAction))?.data).toBe("done");

    expect((await b.post("/two-factor/verify-totp", { code: wrong(uri) })).status).toBe(401);
    await expect(adminPage(b)).rejects.toThrow(CODE_PAGE);
    expect((await b.post("/two-factor/verify-totp", { code: totpFor(uri) })).status).toBe(200);
    expect((await adminPage(b)).user.role).toBe("ADMIN");
  });

  it("does not inherit another session's pass", async () => {
    await enrolled();
    const other = browser();
    await other.signInWithGoogle();
    await expect(adminPage(other)).rejects.toThrow(CODE_PAGE);
  });

  it("does not pass with somebody else's code", async () => {
    const { b, uri } = await enrolled();
    // A second account, signed in, that types the staff member's code.
    store.user.push({ ...store.user[0], id: crypto.randomUUID(), email: "b@example.test" });
    const other = browser();
    await other.signInWithGoogle();
    store.session.at(-1)!.userId = store.user[1]!.id;
    expect((await other.post("/two-factor/verify-totp", { code: totpFor(uri) })).status).toBe(400);
    await expect(adminPage(other)).rejects.toThrow(SETUP_PAGE);
    await expect(adminPage(b)).resolves.toBeTruthy();
  });

  it("cannot be marked by the browser: no field of a request reaches the pass", async () => {
    await enrolled();
    const b = browser();
    const session = await b.signInWithGoogle();
    const passes = store.verification.length;
    for (const path of ["/update-user", "/update-session", "/two-factor/verify-totp"]) {
      await b.post(path, {
        code: "abc",
        twoFactorEnabled: true,
        role: "ADMIN",
        identifier: `two-factor-passed:${session.id}`,
        value: store.twoFactor[0]!.id,
      });
    }
    expect(store.verification).toHaveLength(passes);
    await expect(adminPage(b)).rejects.toThrow(CODE_PAGE);
  });

  it("is not helped by a trusted device", async () => {
    const { uri } = await enrolled();
    const b = browser();
    await b.signIn();
    await b.post("/two-factor/verify-totp", { code: totpFor(uri), trustDevice: true });
    await expect(adminPage(b)).resolves.toBeTruthy();
    await b.post("/sign-out");
    expect((await b.signIn()).body).not.toHaveProperty("twoFactorRedirect");
    await expect(adminPage(b)).rejects.toThrow(CODE_PAGE);
  });

  it("is what a session becomes a week after its code", async () => {
    const { b } = await enrolled();
    for (const row of store.verification) row.expiresAt = new Date(Date.now() - 1);
    await expect(adminPage(b)).rejects.toThrow(CODE_PAGE);
  });

  it("is what a password reset and a password change leave behind", async () => {
    const { b } = await enrolled();
    const changed = await b.post("/change-password", {
      currentPassword: PASSWORD,
      newPassword: "another long password",
      revokeOtherSessions: true,
    });
    expect(changed.status).toBe(200);
    await expect(adminPage(b)).rejects.toThrow(CODE_PAGE);

    const { sendEmail } = await import("@/lib/email");
    await b.post("/request-password-reset", { email: EMAIL, redirectTo: "/reset-password" });
    const { text } = vi.mocked(sendEmail).mock.calls.at(-1)![0] as { text: string };
    const token = /reset-password\/([^?\s]+)/.exec(text)![1];
    expect((await b.post("/reset-password", { newPassword: PASSWORD, token })).status).toBe(200);
    expect(await b.as(getSession)).toBeNull();
    expect((await b.signIn()).body).toMatchObject({ twoFactorRedirect: true });
    expect(store.twoFactor).toHaveLength(1);
  });
});

describe("backup codes", () => {
  it("each work once", async () => {
    const { backupCodes } = await enrolled();
    const b = browser();
    await b.signIn();
    expect((await b.post("/two-factor/verify-backup-code", { code: backupCodes[0] })).status).toBe(200);
    await expect(adminPage(b)).resolves.toBeTruthy();
    const again = browser();
    await again.signIn();
    expect((await again.post("/two-factor/verify-backup-code", { code: backupCodes[0] })).status).toBe(401);
  });

  it("are replaced only with a fresh code, and the old ones stop working", async () => {
    const { b, uri, backupCodes } = await enrolled();
    const refused = await b.as(() => replaceBackupCodes({ code: wrong(uri), isBackupCode: false }));
    expect(refused?.serverError).toBeTruthy();
    const result = await b.as(() => replaceBackupCodes({ code: totpFor(uri), isBackupCode: false }));
    const fresh = result!.data!.backupCodes;
    expect(store.auditLog.at(-1)!.action).toBe("user.two_factor.backup_codes_replaced");

    const other = browser();
    await other.signIn();
    expect((await other.post("/two-factor/verify-backup-code", { code: backupCodes[1] })).status).toBe(401);
    expect((await other.post("/two-factor/verify-backup-code", { code: fresh[0] })).status).toBe(200);
  });
});

describe("turning it off", () => {
  it("needs a fresh code even in a session that has passed", async () => {
    const { b, uri } = await enrolled();
    const res = await b.as(() => turnOffTwoFactor({ code: wrong(uri), isBackupCode: false }));
    expect(res?.serverError).toBeTruthy();
    expect(store.twoFactor).toHaveLength(1);
    await expect(adminPage(b)).resolves.toBeTruthy();
  });

  it("works with a backup code, ends every session, is audited, and closes the staff pages", async () => {
    const { b, backupCodes } = await enrolled();
    const res = await b.as(() => turnOffTwoFactor({ code: backupCodes[0]!, isBackupCode: true }));
    expect(res?.data).toEqual({ ok: true });
    expect(store.session).toHaveLength(0);
    expect(store.auditLog.at(-1)).toMatchObject({
      action: "user.two_factor.disabled",
      actorKind: "ADMIN",
      actorUserId: store.user[0]!.id,
    });
    await b.signIn();
    await expect(adminPage(b)).rejects.toThrow(SETUP_PAGE);
  });

  it("voids every earlier pass, also when the owner resets the account by hand", async () => {
    const { b } = await enrolled();
    // The runbook's reset, except that this session was missed.
    store.twoFactor.length = 0;
    store.user[0]!.twoFactorEnabled = false;
    const other = browser();
    await other.signIn();
    const { body } = await other.post("/two-factor/enable", { password: PASSWORD });
    await other.post("/two-factor/verify-totp", { code: totpFor((body as { totpURI: string }).totpURI) });
    await expect(adminPage(other)).resolves.toBeTruthy();
    await expect(adminPage(b)).rejects.toThrow(CODE_PAGE);
  });
});

describe("the endpoints of the plugin", () => {
  it("that would skip a code are off, those of a newer version included", async () => {
    const paths = Object.values(auth.api)
      .map((endpoint) => (endpoint as { path?: string }).path)
      .filter((path): path is string => path?.startsWith("/two-factor/") ?? false);
    const inUse = ["/two-factor/enable", "/two-factor/verify-backup-code", "/two-factor/verify-totp"];
    expect([...UNUSED_TWO_FACTOR_ENDPOINTS, ...inUse].sort()).toEqual([...paths].sort());

    const { b } = await enrolled();
    for (const path of UNUSED_TWO_FACTOR_ENDPOINTS) {
      expect((await b.post(path, { password: PASSWORD, code: "000000" })).status, path).toBe(404);
    }
    expect((await b.post("/two-factor/enable", { password: PASSWORD })).status).toBe(400);
    expect(store.twoFactor).toHaveLength(1);
  });
});

describe("guessing", () => {
  it("stops after ten codes for one account, from any address and in any session", async () => {
    const { uri } = await enrolled(); // one code used
    const b = browser();
    await b.signInWithGoogle();
    const statuses = [];
    for (let i = 0; i < 9; i++) {
      const path = i % 2 ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp";
      statuses.push((await b.post(path, { code: wrong(uri) })).status);
    }
    expect(statuses).toEqual(Array(9).fill(401));
    expect((await b.post("/two-factor/verify-totp", { code: totpFor(uri) })).status).toBe(429);
    const res = await b.as(() => turnOffTwoFactor({ code: totpFor(uri), isBackupCode: false }));
    expect(res?.serverError).toMatch(/Wait 15 minutes/);
    await expect(adminPage(b)).rejects.toThrow(CODE_PAGE);
  });
});

describe("secrets", () => {
  it("reach neither the log nor Sentry, and are stored encrypted", async () => {
    const lines: unknown[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args) => void lines.push(args));
    }
    const { b, uri, backupCodes } = await enrolled();
    await b.post("/two-factor/verify-totp", { code: wrong(uri) });
    await b.as(() => turnOffTwoFactor({ code: wrong(uri), isBackupCode: false }));
    vi.restoreAllMocks();
    const secret = new URL(uri).searchParams.get("secret")!;
    const seen = JSON.stringify([lines, reported.mock.calls, store.auditLog, store.twoFactor]);
    for (const value of [secret, ...backupCodes]) expect(seen).not.toContain(value);
  });
});

describe("the one way in", () => {
  it("is getSession: nothing else in the app reads a session from better-auth", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
    const readers = files.filter((f) => /\bapi\s*\.getSession\(/.test(readFileSync(join("src", f), "utf8")));
    expect(readers).toEqual([join("lib", "auth", "session.ts")]);
  });
});
