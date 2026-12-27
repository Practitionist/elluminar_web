import { beforeEach, describe, expect, it, vi } from "vitest";

const chatService = vi.hoisted(() => ({ fake: null as unknown }));
vi.mock("@/lib/chat/current", async () => {
  const { createFakeChat } = await import("../support/fake-chat");
  chatService.fake = createFakeChat();
  const { provider } = chatService.fake as ReturnType<typeof createFakeChat>;
  return {
    CHAT_FLAG: "chat",
    chatConfigured: () => true,
    configuredProvider: async () => provider,
    chatProvider: async () => provider,
  };
});

import { blockUser, unblockUser } from "@/actions/accounts";
import AdminAccountsPage from "@/app/(admin)/admin/accounts/page";
import { runningOf } from "@/lib/auth/block-account";
import { syncChats } from "@/lib/chat/sync";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";

import type { createFakeChat } from "../support/fake-chat";
import { renderPage, textOf } from "../support/render";
import { createProjectRun, createTenant, createUser, type TestUser } from "./support/fixtures";
import { actAs } from "./support/session";

/** Staff block an account and open it again: who may, what ends at once, and what is left to staff. */

const service = () => chatService.fake as ReturnType<typeof createFakeChat>;
const mail = vi.mocked(sendEmail);

beforeEach(() => {
  service().rooms.clear();
  service().users.clear();
  service().failing.clear();
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
});

const signedIn = (user: TestUser) =>
  db.session.create({ data: { userId: user.id, token: `t-${user.id}`, expiresAt: new Date(Date.now() + 3_600_000) } });
const block = (userId: string, note = "") => blockUser({ userId, reason: "ABUSE", note });
const bannedOf = async (id: string) => (await db.user.findUniqueOrThrow({ where: { id } })).banned;

describe("blocking an account", () => {
  it("stores the reason, ends the sessions, leaves the chats, tells the person and writes an audit row", async () => {
    const { tenant } = await createTenant();
    const [learner, staff] = [await createUser(), await createUser({ role: "admin" })];
    const { projectRun } = await createProjectRun({ organizationId: tenant.id, learnerId: learner.id });
    await syncChats({ projectRunId: projectRun.id });
    const chat = await db.chat.findFirstOrThrow({ where: { projectRunId: projectRun.id } });
    const inChat = () => service().membersOf(chat.id).includes(`STUDENT:${learner.id}`);
    expect(inChat()).toBe(true);
    await signedIn(learner);

    actAs(staff);
    expect(await block(learner.id, "In the chat of your project on Monday.")).toMatchObject({ data: { mailed: true } });
    const words = "You insulted, threatened or harassed other people. In the chat of your project on Monday.";
    expect(await db.user.findUniqueOrThrow({ where: { id: learner.id } })).toMatchObject({
      banned: true, banReason: words, banExpires: null,
    });
    expect(await db.session.count({ where: { userId: learner.id } })).toBe(0);
    await vi.waitFor(() => expect(inChat()).toBe(false), 5_000);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail.mock.calls[0]![0]).toMatchObject({ kind: "case", to: learner.email, text: expect.stringContaining(words) });
    expect(mail.mock.calls[0]![0].text).toContain("complaints page");
    const row = await db.auditLog.findFirstOrThrow({ where: { action: "user.blocked" }, include: { changes: true } });
    // The code only: a typed sentence can't stay in a log that nobody can erase.
    expect(row).toMatchObject({ actorId: staff.id, entityId: learner.id, changes: [{ field: "reason", after: "ABUSE" }] });

    // What runs is untouched.
    expect((await db.projectRun.findUniqueOrThrow({ where: { id: projectRun.id } })).status).toBe(projectRun.status);
    expect((await block(learner.id))?.serverError).toMatch(/can't be blocked/);

    expect(await unblockUser({ userId: learner.id })).toMatchObject({ data: { mailed: true } });
    expect(await db.user.findUniqueOrThrow({ where: { id: learner.id } })).toMatchObject({ banned: false, banReason: null });
    await vi.waitFor(() => expect(inChat()).toBe(true), 5_000);
    expect(await db.auditLog.count({ where: { action: "user.unblocked" } })).toBe(1);
    expect((await unblockUser({ userId: learner.id }))?.serverError).toMatch(/not blocked/);
  });

  it("is for an admin, and never about themselves or the team", async () => {
    const [person, admin, other, staff] = [
      await createUser(), await createUser({ role: "admin" }), await createUser({ role: "admin" }), await createUser(),
    ];
    await db.user.update({ where: { id: staff.id }, data: { role: "STAFF" } });
    for (const actor of [person, { ...staff, role: "STAFF" }]) {
      actAs(actor);
      expect((await block(person.id))?.serverError).toMatch(/Admin access/);
      expect((await unblockUser({ userId: person.id }))?.serverError).toMatch(/Admin access/);
    }
    actAs(admin);
    expect((await block(admin.id))?.serverError).toMatch(/yourself/);
    for (const { id } of [other, staff]) expect((await block(id))?.serverError).toMatch(/our own team/);
    for (const { id } of [person, admin, other, staff]) expect(await bannedOf(id)).toBe(false);
  });

  it("stands when the email fails, and says so", async () => {
    const [person, admin] = [await createUser(), await createUser({ role: "admin" })];
    mail.mockRejectedValue(new Error("down"));
    actAs(admin);
    expect((await block(person.id))?.data).toEqual({ mailed: false });
    expect(await bannedOf(person.id)).toBe(true);
  });
});

it("the page shows what still runs before staff decide", async () => {
  const { tenant, owner } = await createTenant();
  const learner = await createUser();
  const ctx = await createProjectRun({ organizationId: tenant.id, learnerId: learner.id, run: { status: "IN_PROGRESS" } });
  const college = (await createTenant({ type: "COLLEGE" })).tenant;
  const license = await db.license.create({
    data: {
      organizationId: college.id, kind: "CATALOG", basis: "TRIAL", scopeAll: true, seats: 5, status: "ACTIVE", activatedAt: new Date(),
      startsAt: new Date(Date.now() - 86_400_000), endsAt: new Date(Date.now() + 86_400_000),
    },
  });
  await db.licenseSeat.create({
    data: { organizationId: college.id, licenseId: license.id, userId: learner.id, status: "ACTIVATED", activatedAt: new Date() },
  });
  const counts = async (id: string) => (await runningOf(id)).map((g) => g.items.length);
  expect(await counts(learner.id)).toEqual([1, 0, 1, 0, 0]);
  expect((await counts(ctx.mentor.id))[1]).toBe(1);
  expect((await runningOf(owner.id))[3]!.items).toMatchObject([{ text: expect.stringContaining("the only owner") }]);

  const page = async (q: string) =>
    textOf(await renderPage(await AdminAccountsPage({ searchParams: Promise.resolve({ q }) })));
  actAs(await createUser({ role: "admin" }));
  const text = await page(learner.email.toUpperCase());
  expect(text).toContain("What still runs");
  expect(text).toContain("refunds nothing");
  expect(text).toContain("Block this account");
  expect(await page("nobody@example.test")).toContain("no such account");
  actAs(learner);
  await expect(page(learner.email)).rejects.toThrow("REDIRECT:/");
});
