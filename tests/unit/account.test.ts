import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /account from end to end: the real better-auth configuration and actions over an in-memory
 * database. tests/integration/account.test.ts repeats the parts that depend on Postgres.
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
const mail = vi.hoisted(() =>
  vi.fn<(message: { to: string; subject: string; text: string }) => Promise<{ id: string }>>(
    async () => ({ id: "1" }),
  ),
);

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
  },
}));
vi.mock("@/lib/db", () => {
  const meets = (value: unknown, want: unknown) => {
    if (!want || typeof want !== "object") return value === want;
    const { gt, not, startsWith } = want as { gt?: Date; not?: unknown; startsWith?: string };
    if (gt) return (value as Date) > gt;
    if (startsWith !== undefined) return String(value).startsWith(startsWith);
    return (value ?? null) !== not;
  };
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([key, want]) => meets(row[key], want));
  // Read through `store` each time: the memory adapter replaces its arrays.
  const model = (name: keyof typeof store) => ({
    findFirst: async ({ where }: { where: Row }) => store[name].find((r) => matches(r, where)) ?? null,
    findMany: async ({ where }: { where: Row }) => store[name].filter((r) => matches(r, where)),
    create: async ({ data }: { data: Row }) => void store[name].push({ id: crypto.randomUUID(), ...data }),
    update: async ({ where, data }: { where: Row; data: Row }) =>
      void Object.assign(store[name].find((r) => matches(r, where))!, data),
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
vi.mock("@/lib/enterprise/roster", () => ({
  activateSeatsForUser: vi.fn(),
  takeUpWaitingSeats: vi.fn(),
}));
vi.mock("@/lib/email", () => ({ sendEmail: mail }));
vi.mock("@/lib/consent", () => ({ recordAdultAcceptance: vi.fn(), withdrawConsent: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  setUser: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

import {
  changePassword,
  confirmEmailChange,
  requestEmailChange,
  signOutDevice,
  signOutOtherDevices,
  updateProfile,
} from "@/actions/account";
import { auth } from "@/lib/auth";
import { listDevices, UNUSED_SESSION_ENDPOINTS } from "@/lib/auth/account";
import { deriveDeviceLabel } from "@/lib/auth/device-label";

const PASSWORD = "correct horse battery";
const EMAIL = "asha@example.test";
const NEW_EMAIL = "asha@new.example.test";
let caller = 0;

async function post(path: string, body: Row, cookie = "") {
  return auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "x-forwarded-for": `198.51.100.${caller++ % 250}`,
        cookie,
      },
      body: JSON.stringify(body),
    }),
  );
}

const cookiesOf = (response: Response) =>
  response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

/** Signs in and makes the following actions run in that browser. */
async function signIn(email = EMAIL, password = PASSWORD) {
  const response = await post("/sign-in/email", { email, password });
  expect(response.status).toBe(200);
  const cookie = cookiesOf(response);
  request.headers = new Headers({ cookie });
  return { cookie, id: store.session.at(-1)!.id as string };
}

async function join(email: string) {
  await post("/sign-up/email", { name: "Asha", email, password: PASSWORD, isAdult: true, acceptTerms: true });
  const user = store.user.find((u) => u.email === email)!;
  Object.assign(user, { emailVerified: true, adultConfirmedAt: new Date() });
  return user;
}

const newestCode = () => /\b\d{6}\b/.exec(mail.mock.calls.at(-1)![0].text)![0];
const audited = () => store.auditLog.map((row) => row.action);

beforeEach(async () => {
  vi.stubGlobal("fetch", async () => new Response(""));
  for (const key of Object.keys(store) as Array<keyof typeof store>) store[key] = [];
  request.headers = new Headers();
  await join(EMAIL);
  mail.mockClear();
});

describe("better-auth's own session and email-change endpoints", () => {
  it("are closed to the browser", async () => {
    const { cookie } = await signIn();
    for (const path of [
      ...UNUSED_SESSION_ENDPOINTS,
      "/email-otp/request-email-change",
      "/email-otp/change-email",
    ]) {
      expect((await post(path, { newEmail: NEW_EMAIL }, cookie)).status, path).toBe(404);
    }
  });
});

describe("changing the password", () => {
  const change = (currentPassword: string) =>
    changePassword({ currentPassword, newPassword: "another long password" });

  it("needs the current one, signs out other devices and is recorded", async () => {
    await signIn();
    const other = store.session.at(-1)!.id;
    await signIn();
    expect((await change("not it at all"))?.serverError).toBe("That password isn't right.");
    expect(audited()).toEqual([]);

    const done = await change(PASSWORD);
    expect(done?.data).toEqual({ ok: true });
    expect(store.session).toHaveLength(1);
    expect(store.session[0]!.id).not.toBe(other);
    expect(audited()).toEqual(["user.password.changed"]);
  });

  it("applies the length rule", async () => {
    await signIn();
    const result = await changePassword({ currentPassword: PASSWORD, newPassword: "short" });
    expect(result?.serverError).toMatch(/at least 10/);
  });

  it("stops after ten tries for one account", async () => {
    await signIn();
    for (let i = 0; i < 10; i++) await change("not it at all");
    expect((await change(PASSWORD))?.serverError).toMatch(/Too many password attempts/);
    // Ten real password hashes are slow on a busy machine.
  }, 20_000);
});

describe("changing the email address", () => {
  it("needs the password before any code is mailed", async () => {
    await signIn();
    expect((await requestEmailChange({ newEmail: NEW_EMAIL }))?.serverError).toBe("Enter your password.");
    const wrong = await requestEmailChange({ newEmail: NEW_EMAIL, password: "not it at all" });
    expect(wrong?.serverError).toBe("That password isn't right.");
    expect(mail).not.toHaveBeenCalled();
  });

  it("takes a code from the new address, tells the old one and is recorded", async () => {
    const user = store.user[0]!;
    await signIn();
    await post("/request-password-reset", { email: EMAIL, redirectTo: "/reset-password" });
    mail.mockClear();

    await requestEmailChange({ newEmail: "Asha@New.Example.Test", password: PASSWORD });
    expect(mail.mock.calls.map(([m]) => m.to)).toEqual([NEW_EMAIL]);
    expect(store.user[0]!.email).toBe(EMAIL);
    const code = newestCode();

    const wrong = await confirmEmailChange({ newEmail: NEW_EMAIL, code: code === "000000" ? "000001" : "000000" });
    expect(wrong?.serverError).toMatch(/isn't right/);
    expect((await confirmEmailChange({ newEmail: NEW_EMAIL, code }))?.data).toEqual({ ok: true });

    expect(store.user[0]!.email).toBe(NEW_EMAIL);
    const notice = mail.mock.calls.at(-1)![0];
    expect(notice.to).toBe(EMAIL);
    expect(notice.text).toContain("a***@new.example.test");
    expect(notice.text).not.toContain(NEW_EMAIL);
    expect(audited()).toEqual(["user.email.changed"]);
    expect(JSON.stringify(store.auditLog)).not.toContain("example.test");
    // The reset link in the old inbox no longer opens the account.
    expect(store.verification.filter((v) => v.value === user.id)).toEqual([]);
  });

  it("answers the same for an address that is taken, and mails nothing", async () => {
    await join("ravi@example.test");
    mail.mockClear();
    await signIn();
    const result = await requestEmailChange({ newEmail: "ravi@example.test", password: PASSWORD });
    expect(result?.data).toEqual({ ok: true });
    expect(mail).not.toHaveBeenCalled();
  });

  it("asks someone without a password for a sign-in in the last 15 minutes", async () => {
    await signIn();
    store.account = [];
    expect((await requestEmailChange({ newEmail: NEW_EMAIL }))?.data).toEqual({ ok: true });
    store.session[0]!.createdAt = new Date(Date.now() - 16 * 60_000);
    expect((await requestEmailChange({ newEmail: NEW_EMAIL }))?.serverError).toMatch(/sign in again/i);
  });

  it("sends five codes a day at most", async () => {
    await signIn();
    for (let i = 0; i < 5; i++) await requestEmailChange({ newEmail: NEW_EMAIL, password: PASSWORD });
    const sixth = await requestEmailChange({ newEmail: NEW_EMAIL, password: PASSWORD });
    expect(sixth?.serverError).toMatch(/too many times today/);
  });
});

describe("signed-in devices", () => {
  it("are listed without their tokens, this one first", async () => {
    await signIn();
    const current = await signIn();
    const devices = await listDevices(store.user[0]!.id as string, current.id);
    expect(devices.map((d) => d.isCurrent)).toEqual([true, false]);
    for (const device of devices) {
      expect(Object.keys(device).sort()).toEqual(["id", "isCurrent", "label", "lastSeenAt"]);
    }
  });

  it("cannot be signed out by someone else's id", async () => {
    await join("ravi@example.test");
    const theirs = await signIn("ravi@example.test");
    await signIn();
    const result = await signOutDevice({ sessionId: theirs.id });
    expect(result?.serverError).toBe("That device is already signed out.");
    expect(store.session).toHaveLength(2);
    expect(audited()).toEqual([]);
  });

  it("are signed out one at a time or all but this one", async () => {
    const first = await signIn();
    await signIn();
    const current = await signIn();
    expect((await signOutDevice({ sessionId: current.id }))?.serverError).toMatch(/Sign out/);
    expect((await signOutDevice({ sessionId: first.id }))?.data).toEqual({ ok: true });
    expect((await signOutOtherDevices())?.data).toEqual({ count: 1 });
    expect(store.session.map((s) => s.id)).toEqual([current.id]);
    expect((await signOutOtherDevices())?.data).toEqual({ count: 0 });
    expect(audited()).toEqual(["user.session.revoked", "user.sessions.revoked_others"]);
  });
});

describe("the profile", () => {
  it("takes a name and an optional phone number", async () => {
    await signIn();
    await updateProfile({ name: "  Asha   Rao ", phone: "+91 98765 43210" });
    expect(store.user[0]).toMatchObject({ name: "Asha Rao", phone: "+91 98765 43210" });
    await updateProfile({ name: "Asha Rao", phone: "" });
    expect(store.user[0]!.phone).toBeNull();
  });

  it.each([
    ["a web address as a name", { name: "evil.com", phone: "" }],
    ["letters in the phone number", { name: "Asha", phone: "call me 12345678" }],
    ["too few digits", { name: "Asha", phone: "12345" }],
  ])("refuses %s", async (_label, input) => {
    await signIn();
    expect((await updateProfile(input))?.validationErrors).toBeDefined();
    expect(store.user[0]!.name).toBe("Asha");
  });
});

describe("a device's name", () => {
  it.each([
    ["Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537 Edg/130", "Edge on Windows"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18 like Mac OS X) CriOS/130 Safari/604", "Chrome on iPhone"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X) Version/18 Safari/605", "Safari on macOS"],
    ["curl/8.0", "Unknown device"],
    [null, "Unknown device"],
  ])("comes from %s", (userAgent, label) => {
    expect(deriveDeviceLabel(userAgent)).toBe(label);
  });
});
