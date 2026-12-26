import { beforeEach, describe, expect, it, vi } from "vitest";

import { totpFor } from "../../scripts/ci/totp";

/**
 * The real better-auth configuration, guards and actions on Postgres. Every way round the rule is
 * tried in tests/unit/staff-two-factor.test.ts; here the same rows are written by the database.
 */

const request = vi.hoisted(() => {
  // Set before `@/env` is first read.
  process.env.NEXT_PUBLIC_APP_URL ??= "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET ??= "integration-only-0123456789-abcdefgh";
  return { headers: new Headers() };
});
vi.mock("@/lib/auth", async (original) => original());
vi.mock("next/headers", async () => {
  const { cookieJar } = await import("./support/session");
  return { headers: async () => request.headers, cookies: async () => cookieJar };
});

import { replaceBackupCodes, turnOffTwoFactor } from "@/actions/two-factor";
import { auth } from "@/lib/auth";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { adminActionClient } from "@/lib/safe-action";

const ACCOUNT = { email: "staff@example.test", password: "correct horse battery" };
const adminAction = adminActionClient.action(async () => "done");
let caller = 0;

/** Posts as the browser in `request.headers` and keeps the cookies it is given. */
async function post(path: string, body: Record<string, unknown>) {
  const response = await auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "x-forwarded-for": `198.51.100.${caller++}`,
        cookie: request.headers.get("cookie") ?? "",
      },
      body: JSON.stringify(body),
    }),
  );
  const cookies = response.headers.getSetCookie().map((c) => c.split(";")[0]);
  if (cookies.length) request.headers = new Headers({ cookie: cookies.join("; ") });
  return response;
}

async function setUp() {
  const enabled = await post("/two-factor/enable", { password: ACCOUNT.password });
  expect(enabled.status).toBe(200);
  const { totpURI, backupCodes } = (await enabled.json()) as { totpURI: string; backupCodes: string[] };
  expect((await post("/two-factor/verify-totp", { code: totpFor(totpURI) })).status).toBe(200);
  return { uri: totpURI, backupCodes };
}

beforeEach(async () => {
  vi.stubGlobal("fetch", async () => new Response(""));
  request.headers = new Headers();
  await post("/sign-up/email", { name: "Asha", ...ACCOUNT, isAdult: true, acceptTerms: true });
  await db.user.update({
    where: { email: ACCOUNT.email },
    data: { emailVerified: true, adultConfirmedAt: new Date(), role: "ADMIN" },
  });
  request.headers = new Headers();
  expect((await post("/sign-in/email", ACCOUNT)).status).toBe(200);
});

describe("staff two-factor", () => {
  it("opens the staff pages and actions only once it is set up and passed", async () => {
    await expect(requirePlatformAdmin()).rejects.toThrow("REDIRECT:/two-factor/setup");
    expect((await adminAction())?.serverError).toMatch(/two-factor/);

    const { uri } = await setUp();
    expect((await requirePlatformAdmin()).user.role).toBe("ADMIN");
    expect((await adminAction())?.data).toBe("done");

    request.headers = new Headers();
    await post("/sign-in/email", ACCOUNT);
    expect((await adminAction())?.serverError).toBe("You must be signed in.");
    await post("/two-factor/verify-totp", { code: totpFor(uri) });
    expect((await adminAction())?.data).toBe("done");
  });

  it("asks a session made without the challenge, as Google makes them", async () => {
    await setUp();
    // The same browser, but its session is swapped for a new one with the same cookie.
    const old = await db.session.findFirstOrThrow();
    await db.session.delete({ where: { id: old.id } });
    await db.session.create({ data: { token: old.token, userId: old.userId, expiresAt: old.expiresAt } });
    await expect(requirePlatformAdmin()).rejects.toThrow("REDIRECT:/two-factor?next=%2Fadmin");
    expect((await adminAction())?.serverError).toMatch(/two-factor/);
  });

  it("replaces backup codes in a format better-auth reads, and records it", async () => {
    const { uri, backupCodes } = await setUp();
    const result = await replaceBackupCodes({ code: totpFor(uri), isBackupCode: false });
    const fresh = result!.data!.backupCodes;

    request.headers = new Headers();
    await post("/sign-in/email", ACCOUNT);
    expect((await post("/two-factor/verify-backup-code", { code: backupCodes[0] })).status).toBe(401);
    expect((await post("/two-factor/verify-backup-code", { code: fresh[0] })).status).toBe(200);
    expect((await adminAction())?.data).toBe("done");
  });

  it("turns off with a backup code: sessions end and both changes are in the audit log", async () => {
    const { backupCodes } = await setUp();
    expect((await turnOffTwoFactor({ code: "wrong-wrong", isBackupCode: true }))?.serverError).toBeTruthy();
    expect(await db.twoFactor.count()).toBe(1);

    const result = await turnOffTwoFactor({ code: backupCodes[0]!, isBackupCode: true });
    expect(result?.data).toEqual({ ok: true });
    expect(await db.twoFactor.count()).toBe(0);
    expect(await db.session.count()).toBe(0);
    expect((await db.user.findFirstOrThrow()).twoFactorEnabled).toBe(false);
    const audit = await db.auditLog.findMany({ orderBy: { createdAt: "asc" } });
    expect(audit.map((row) => [row.action, row.actorKind])).toEqual([
      ["user.two_factor.enabled", "ADMIN"],
      ["user.two_factor.disabled", "ADMIN"],
    ]);
  });
});
