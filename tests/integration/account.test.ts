import { beforeEach, describe, expect, it, vi } from "vitest";

/** /account's actions against Postgres, through the real better-auth configuration. */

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

import {
  changePassword,
  confirmEmailChange,
  requestEmailChange,
  signOutDevice,
  signOutOtherDevices,
  withdrawMarketingConsent,
} from "@/actions/account";
import { auth } from "@/lib/auth";
import { publishNotice, recordConsent } from "@/lib/consent";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";

const PASSWORD = "correct horse battery";
const EMAIL = "asha@example.test";
const NEW_EMAIL = "asha@new.example.test";
let caller = 0;

async function post(path: string, body: Record<string, unknown>) {
  return auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "x-forwarded-for": `203.0.113.${caller++ % 250}`,
      },
      body: JSON.stringify(body),
    }),
  );
}

async function join(email: string) {
  await post("/sign-up/email", { name: "Asha", email, password: PASSWORD, isAdult: true, acceptTerms: true });
  return db.user.update({
    where: { email },
    data: { emailVerified: true, adultConfirmedAt: new Date() },
  });
}

/** Signs in, makes the following actions run in that browser and returns the session's id. */
async function signIn(email = EMAIL, password = PASSWORD) {
  const response = await post("/sign-in/email", { email, password });
  expect(response.status).toBe(200);
  const cookie = response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  request.headers = new Headers({ cookie });
  const session = await db.session.findFirstOrThrow({
    where: { user: { email } },
    orderBy: { createdAt: "desc" },
  });
  return session.id;
}

const audited = async () =>
  (await db.auditLog.findMany({ orderBy: { createdAt: "asc" } })).map((row) => row.action);

let userId: string;
beforeEach(async () => {
  vi.stubGlobal("fetch", async () => new Response(""));
  request.headers = new Headers();
  userId = (await join(EMAIL)).id;
  vi.mocked(sendEmail).mockClear();
});

describe("devices", () => {
  it("are not signed out by someone else's session id", async () => {
    await join("ravi@example.test");
    const theirs = await signIn("ravi@example.test");
    await signIn();
    expect((await signOutDevice({ sessionId: theirs }))?.serverError).toBeDefined();
    expect(await db.session.count({ where: { id: theirs } })).toBe(1);
    await signOutOtherDevices();
    expect(await db.session.count({ where: { id: theirs } })).toBe(1);
  });

  it("keep the last session, and record only what was ended", async () => {
    const only = await signIn();
    expect((await signOutOtherDevices())?.data).toEqual({ count: 0 });
    expect(await db.session.findMany({ where: { userId }, select: { id: true } })).toEqual([{ id: only }]);
    expect(await audited()).toEqual([]);

    await signIn();
    expect((await signOutDevice({ sessionId: only }))?.data).toEqual({ ok: true });
    expect(await db.session.count({ where: { userId } })).toBe(1);
    expect(await audited()).toEqual(["user.session.revoked"]);
  });
});

describe("messages in the browser", () => {
  const allow = (sessionId: string) =>
    db.browserSubscription.create({
      data: { userId, sessionId, endpoint: `https://fcm.googleapis.com/fcm/send/${sessionId}`, p256dh: "x", auth: "x" },
    });
  const allowed = async () =>
    (await db.browserSubscription.findMany({ where: { userId } })).map((b) => b.sessionId);

  it("end on a device with the sign-in there, and stay on the others", async () => {
    const [first, second] = [await signIn(), await signIn()];
    await allow(first);
    await allow(second);
    await signOutOtherDevices();
    expect(await allowed()).toEqual([second]);
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-out", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: request.headers.get("cookie")!,
        },
        body: "{}",
      }),
    );
    expect(response.status).toBe(200);
    expect(await allowed()).toEqual([]);
  });

  it("end everywhere with a new password, which ends all sessions", async () => {
    await allow(await signIn());
    await allow(await signIn());
    await changePassword({ currentPassword: PASSWORD, newPassword: "another long password" });
    expect(await allowed()).toEqual([]);
  });
});

describe("password and email", () => {
  it("changes the password, leaving one session and an audit row", async () => {
    await signIn();
    await signIn();
    const result = await changePassword({ currentPassword: PASSWORD, newPassword: "another long password" });
    expect(result?.data).toEqual({ ok: true });
    expect(await db.session.count({ where: { userId } })).toBe(1);
    expect(await audited()).toEqual(["user.password.changed"]);
  });

  it("changes the address with a code and drops old reset links", async () => {
    await signIn();
    await post("/request-password-reset", { email: EMAIL, redirectTo: "/reset-password" });
    vi.mocked(sendEmail).mockClear();
    await requestEmailChange({ newEmail: NEW_EMAIL, password: PASSWORD });
    const { text } = vi.mocked(sendEmail).mock.calls.at(-1)![0] as { text: string };
    const code = /\b\d{6}\b/.exec(text)![0];
    expect((await confirmEmailChange({ newEmail: NEW_EMAIL, code }))?.data).toEqual({ ok: true });
    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).email).toBe(NEW_EMAIL);
    expect(await db.verification.count({ where: { value: userId } })).toBe(0);
    expect(await audited()).toEqual(["user.email.changed"]);
  });
});

describe("an invitation waiting for the old address", () => {
  const waiting = async () => {
    const owner = await join("owner@example.test");
    const { id: organizationId } = await db.organization.create({
      data: { slug: "college", displayName: "College", type: "COLLEGE", status: "APPROVED" },
    });
    return db.invitation.create({
      data: {
        organizationId,
        email: EMAIL,
        tokenHash: "hash",
        expiresAt: new Date(Date.now() + 86_400_000),
        inviterId: owner.id,
      },
    });
  };
  const changeAddress = async () => {
    await requestEmailChange({ newEmail: NEW_EMAIL, password: PASSWORD });
    const { text } = vi.mocked(sendEmail).mock.calls.at(-1)![0] as { text: string };
    const code = /\b\d{6}\b/.exec(text)![0];
    const wrong = code === "000000" ? "000001" : "000000";
    expect((await confirmEmailChange({ newEmail: NEW_EMAIL, code: wrong }))?.serverError).toBeDefined();
    const before = await db.invitation.findFirstOrThrow();
    expect(before.movedToUserId).toBeNull();
    expect((await confirmEmailChange({ newEmail: NEW_EMAIL, code }))?.data).toEqual({ ok: true });
  };

  it("notes the account only once the new address is proven, and still shows the old one", async () => {
    await waiting();
    await signIn();
    await changeAddress();
    expect(await db.invitation.findFirstOrThrow()).toMatchObject({
      email: EMAIL,
      movedToUserId: userId,
    });
  });
});

describe("marketing consent", () => {
  it("is withdrawn by a new record, once", async () => {
    const notice = await publishNotice({ purpose: "MARKETING_EMAIL", body: "May we write?" });
    await recordConsent(db, {
      userId,
      purpose: "MARKETING_EMAIL",
      noticeVersionId: notice.id,
      decision: "GRANTED",
    });
    await signIn();
    expect((await withdrawMarketingConsent())?.data).toEqual({ withdrawn: true });
    expect((await withdrawMarketingConsent())?.data).toEqual({ withdrawn: false });
    const records = await db.consentRecord.findMany({
      where: { userId, purpose: "MARKETING_EMAIL" },
      orderBy: { recordedAt: "asc" },
    });
    expect(records.map((r) => r.decision)).toEqual(["GRANTED", "WITHDRAWN"]);
  });
});
