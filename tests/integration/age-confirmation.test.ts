import { beforeEach, describe, expect, it, vi } from "vitest";

import { confirmAge, deleteUnconfirmedAccount } from "@/actions/consent";
import { toggleFeatureFlag } from "@/actions/ops";
import { acceptInvitation } from "@/actions/tenant";
import { createOrgInvitation } from "@/lib/auth/organizations";
import { requireUser } from "@/lib/auth/session";
import { recordAdultAcceptance } from "@/lib/consent";
import { PRIVACY_NOTICE, TERMS_NOTICE } from "@/lib/consent/notices";
import { db } from "@/lib/db";

import { startCheckout } from "./support/checkout";
import { createCourse, createTenant, createUser } from "./support/fixtures";
import { actAs } from "./support/session";

// Set before `@/env` is first read: the sign-up tests run the real better-auth configuration and its
// Prisma adapter, so the hooks write real rows.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_APP_URL ??= "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET ??= "integration-only-0123456789-abcdefgh";
});

// The breached-password service: no password is listed.
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(""));
});

async function signUp(body: Record<string, unknown>, ip: string) {
  const { auth } = await vi.importActual<typeof import("@/lib/auth")>("@/lib/auth");
  return auth.handler(
    new Request("http://localhost:3000/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "x-forwarded-for": ip,
      },
      body: JSON.stringify({
        name: "Asha",
        email: "asha@example.test",
        password: "correct horse battery",
        ...body,
      }),
    }),
  );
}

const records = (userId: string) =>
  db.consentRecord.findMany({
    where: { userId },
    include: { noticeVersion: true },
    orderBy: { purpose: "asc" },
  });

describe("sign-up", () => {
  it("records the yes, both acceptances and the words shown", async () => {
    const response = await signUp({ isAdult: true, acceptTerms: true }, "203.0.113.10");
    expect(response.status).toBe(200);
    const user = await db.user.findUniqueOrThrow({ where: { email: "asha@example.test" } });
    expect(user.adultConfirmedAt).not.toBeNull();
    expect(
      (await records(user.id)).map((r) => [r.purpose, r.decision, r.noticeVersion.body]),
    ).toEqual([
      ["TERMS_OF_USE", "GRANTED", TERMS_NOTICE],
      ["PRIVACY_NOTICE", "GRANTED", PRIVACY_NOTICE],
    ]);
  });

  it("stores nothing for a no", async () => {
    const response = await signUp({ isAdult: false, acceptTerms: true }, "203.0.113.11");
    expect(response.status).toBe(400);
    expect(await db.user.count()).toBe(0);
    expect(await db.account.count()).toBe(0);
    expect(await db.consentRecord.count()).toBe(0);
    expect(await db.noticeVersion.count()).toBe(0);
  });
});

describe("an account without a record", () => {
  async function unconfirmed() {
    const user = await createUser();
    return { ...user, adultConfirmedAt: null };
  }

  it("is held at the gate until it confirms, once", async () => {
    const user = await unconfirmed();
    const { tenant, owner } = await createTenant({ type: "ENTERPRISE" });
    const invited = await createOrgInvitation({
      organizationId: tenant.id,
      email: user.email,
      role: "MEMBER",
      inviterId: owner.id,
    });
    if (!invited.ok) throw new Error(invited.reason);

    actAs(user);
    await expect(requireUser("/learn/org")).rejects.toThrow(
      "REDIRECT:/confirm-age?next=%2Flearn%2Forg",
    );
    expect((await acceptInvitation({ token: invited.token }))?.serverError).toMatch(/18 or older/);

    expect((await confirmAge({ isAdult: true, acceptTerms: true }))?.data).toEqual({ ok: true });
    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.adultConfirmedAt).not.toBeNull();
    expect(await records(user.id)).toHaveLength(2);

    actAs(row);
    expect((await acceptInvitation({ token: invited.token }))?.data?.destination).toBe(
      "/learn/org",
    );
    expect(await recordAdultAcceptance(user.id)).toBe(false);
    expect(await records(user.id)).toHaveLength(2);
  });

  it("records nothing for a no", async () => {
    const user = await unconfirmed();
    actAs(user);
    const result = await confirmAge({ isAdult: false as true, acceptTerms: true });
    expect(result?.validationErrors).toBeTruthy();
    expect(await db.consentRecord.count()).toBe(0);
  });
});

describe("a no at the gate", () => {
  async function googleStyle() {
    const user = await createUser();
    await db.account.create({
      data: { userId: user.id, providerId: "google", accountId: `g-${user.id}` },
    });
    await db.session.create({
      data: { userId: user.id, token: `t-${user.id}`, expiresAt: new Date(Date.now() + 60_000) },
    });
    await db.verification.create({
      data: { identifier: user.email, value: "x", expiresAt: new Date(Date.now() + 60_000) },
    });
    return user;
  }

  it("deletes a fresh account and everything used to sign in to it", async () => {
    const user = await googleStyle();
    actAs({ ...user, adultConfirmedAt: null });
    expect((await deleteUnconfirmedAccount({ confirm: true }))?.data).toEqual({ removed: true });
    expect(await db.user.count({ where: { id: user.id } })).toBe(0);
    expect(await db.account.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.session.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.verification.count({ where: { identifier: user.email } })).toBe(0);
    expect(await db.consentRecord.count()).toBe(0);
  });

  it("never touches a confirmed account", async () => {
    const user = await googleStyle();
    await recordAdultAcceptance(user.id);
    // Even a stale session that still reads as unconfirmed.
    actAs({ ...user, adultConfirmedAt: null });
    expect((await deleteUnconfirmedAccount({ confirm: true }))?.data).toEqual({ removed: false });
    expect(await db.user.count({ where: { id: user.id } })).toBe(1);
    expect(await db.account.count({ where: { userId: user.id } })).toBe(1);
  });

  it("keeps an account that has an order", async () => {
    const user = await googleStyle();
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    await startCheckout(user, [course.id]);

    actAs({ ...user, adultConfirmedAt: null });
    expect((await deleteUnconfirmedAccount({ confirm: true }))?.data).toEqual({ removed: false });
    expect(await db.user.count({ where: { id: user.id } })).toBe(1);
    expect(await db.order.count({ where: { userId: user.id } })).toBe(1);
  });
});

describe("feature flag audit", () => {
  it("writes one row per real change", async () => {
    await db.featureFlag.create({ data: { key: "a-flag", enabled: false } });
    actAs(await createUser({ role: "admin" }));
    await toggleFeatureFlag({ key: "a-flag", enabled: true });
    await toggleFeatureFlag({ key: "a-flag", enabled: true });
    expect(await db.auditLog.count({ where: { action: "feature_flag.toggled" } })).toBe(1);
  });
});
