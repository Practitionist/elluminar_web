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

import {
  blockInChat,
  closeChatReport,
  connectChat,
  muteChat,
  readChatAsStaff,
  removeChatMessage,
  reportChat,
  setUpChat,
} from "@/actions/chat";
import { takeOffline } from "@/actions/moderation";
import { listChats, loadChatPage, projectChatLink } from "@/lib/chat/access";
import { receiveChatEvent, retryChatEvents } from "@/lib/chat/events";
import { unreadChatEmails } from "@/lib/chat/notices";
import { maintainChats, syncChats } from "@/lib/chat/sync";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { sweepReminders } from "@/lib/reminders";
import { RETENTION } from "@/lib/retention";

import type { createFakeChat } from "../support/fake-chat";
import { databaseMessage } from "./support/database-error";
import { createCourse, createProjectRun, createTenant, createUser, enrol } from "./support/fixtures";
import { actAs } from "./support/session";

/** Chats: who is in them and when that ends, what is kept, who is told, and what staff may see. */

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const ago = (ms: number) => new Date(Date.now() - ms);
const service = () => chatService.fake as ReturnType<typeof createFakeChat>;
const mail = vi.mocked(sendEmail);

beforeEach(() => {
  const fake = service();
  fake.rooms.clear();
  fake.users.clear();
  fake.failing.clear();
  fake.calls.length = 0;
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
});

const chatOf = (where: { projectRunId?: string; cohortId?: string }) => db.chat.findFirstOrThrow({ where });
const team = (id: string) => `TEAM:${id}`;
const student = (id: string) => `STUDENT:${id}`;

async function projectChat() {
  const { tenant, owner } = await createTenant();
  const learner = await createUser();
  const ctx = await createProjectRun({ organizationId: tenant.id, learnerId: learner.id });
  await syncChats({ projectRunId: ctx.projectRun.id });
  const chat = await chatOf({ projectRunId: ctx.projectRun.id });
  return { ...ctx, tenant, owner, learner, chatId: chat.id, runId: ctx.projectRun.id };
}

async function cohortChat(students = 2) {
  const { tenant, owner } = await createTenant();
  const { course } = await createCourse(tenant.id);
  await db.courseInstructor.create({
    data: { organizationId: tenant.id, courseId: course.id, userId: owner.id, position: 0 },
  });
  const cohort = await db.cohort.create({
    data: {
      organizationId: tenant.id,
      courseId: course.id,
      name: "January",
      slug: "january",
      startsAt: ago(DAY),
      status: "RUNNING",
    },
  });
  const people = [];
  for (let i = 0; i < students; i += 1) {
    const user = await createUser();
    const enrollment = await enrol(user, course.id, { cohortId: cohort.id });
    people.push({ ...user, enrollmentId: enrollment.id });
  }
  await syncChats({ cohortId: cohort.id });
  const chat = await chatOf({ cohortId: cohort.id });
  return { tenant, owner, course, cohort, people, chatId: chat.id };
}

let sequence = 0;
/** The service reports a message. */
async function say(
  chatId: string,
  authorId: string,
  opts: { ref?: string; at?: Date; deletedAt?: Date; announcement?: boolean; body?: string } = {},
) {
  const ref = opts.ref ?? `message-${(sequence += 1)}`;
  const { body, signature } = service().sign({
    type: "message",
    chatId,
    message: {
      ref,
      authorId,
      body: opts.body ?? "Hello",
      announcement: opts.announcement ?? false,
      sentAt: opts.at ?? new Date(),
      deletedAt: opts.deletedAt ?? null,
    },
  });
  expect(await receiveChatEvent(body, signature)).toBe("handled");
  return ref;
}
const readUntil = async (chatId: string, userId: string, at: Date) => {
  const { body, signature } = service().sign({ type: "read", chatId, userId, at });
  await receiveChatEvent(body, signature);
};

describe("a project's chat", () => {
  it("has the student and the current mentor, and nobody else can open it", async () => {
    const ctx = await projectChat();
    expect(service().membersOf(ctx.chatId)).toEqual([student(ctx.learner.id), team(ctx.mentor.id)].sort());

    const college = await createTenant({ type: "COLLEGE" });
    await db.membership.create({
      data: { organizationId: college.tenant.id, userId: ctx.learner.id, role: "ORG_STUDENT" },
    });
    const otherMentor = await createUser();
    await db.mentorProfile.create({ data: { userId: otherMentor.id, headline: "Other", status: "ACTIVE" } });
    const admin = await createUser({ role: "admin" });
    for (const stranger of [await createUser(), otherMentor, college.owner, ctx.owner, admin]) {
      actAs(stranger);
      expect((await connectChat({ chatId: ctx.chatId }))?.serverError).toMatch(/isn't open to you/);
      expect(await loadChatPage(ctx.chatId, stranger.id, "TEAM")).toBeNull();
      expect(await projectChatLink(ctx.runId, stranger.id)).toBeNull();
    }
    actAs(ctx.learner);
    expect((await connectChat({ chatId: ctx.chatId }))?.data).toMatchObject({
      token: `token-for-${ctx.learner.id}`,
    });
    expect((await loadChatPage(ctx.chatId, ctx.learner.id, "STUDENT"))?.open).toBe(true);
    // The student's place does not open the mentor's page.
    expect(await loadChatPage(ctx.chatId, ctx.learner.id, "TEAM")).toBeNull();
  });

  it("starts with the mentor, not with the purchase", async () => {
    const { tenant } = await createTenant();
    const learner = await createUser();
    const { projectRun } = await createProjectRun({
      organizationId: tenant.id,
      learnerId: learner.id,
      run: { status: "PENDING_KICKOFF" },
    });
    await syncChats({ all: true });
    expect(await db.chat.count()).toBe(0);
    await db.projectRun.update({ where: { id: projectRun.id }, data: { status: "IN_PROGRESS", startedAt: new Date() } });
    await syncChats({ all: true });
    expect(await db.chat.count()).toBe(1);
  });

  it("moves to a new mentor, who can read what was said", async () => {
    const ctx = await projectChat();
    await say(ctx.chatId, ctx.learner.id, { body: "Before" });
    const next = await createUser();
    const profile = await db.mentorProfile.create({ data: { userId: next.id, headline: "Next", status: "ACTIVE" } });
    await db.mentorAssignment.update({ where: { id: ctx.assignment.id }, data: { unassignedAt: new Date() } });
    await db.mentorAssignment.create({ data: { ...ctx.assignment, id: undefined, mentorProfileId: profile.id } });

    // The old one is refused at once, before the service has been told.
    actAs(ctx.mentor);
    expect((await connectChat({ chatId: ctx.chatId }))?.serverError).toMatch(/isn't open to you/);
    await syncChats({ projectRunId: ctx.runId });
    expect(service().membersOf(ctx.chatId)).toEqual([student(ctx.learner.id), team(next.id)].sort());
    expect((await loadChatPage(ctx.chatId, next.id, "TEAM"))?.open).toBe(true);
    expect(await db.chatMessage.count({ where: { chatId: ctx.chatId, body: "Before" } })).toBe(1);
  });

  it.each(["PASSED", "FAILED", "WITHDRAWN", "REFUNDED"] as const)("can only be read after %s", async (status) => {
    const ctx = await projectChat();
    await db.projectRun.update({
      where: { id: ctx.runId },
      data: { status, ...(status === "PASSED" || status === "FAILED" ? { completedAt: new Date(), finalScoreBps: 5000 } : {}) },
    });
    await syncChats({ all: true });
    expect(service().rooms.get(ctx.chatId)?.open).toBe(false);
    expect((await chatOf({ projectRunId: ctx.runId })).closedAt).not.toBeNull();
    expect((await loadChatPage(ctx.chatId, ctx.learner.id, "STUDENT"))?.open).toBe(false);
  });

  it("loses a mentor or student who is suspended, and an erased one with everything they wrote", async () => {
    const ctx = await projectChat();
    await say(ctx.chatId, ctx.learner.id, { body: "My address" });
    await db.mentorProfile.update({ where: { id: ctx.profile.id }, data: { status: "SUSPENDED" } });
    await syncChats({ userId: ctx.mentor.id });
    expect(service().membersOf(ctx.chatId)).toEqual([student(ctx.learner.id)]);
    await db.user.update({ where: { id: ctx.learner.id }, data: { banned: true } });
    await syncChats({ userId: ctx.learner.id });
    expect(service().membersOf(ctx.chatId)).toEqual([]);

    await db.user.update({ where: { id: ctx.learner.id }, data: { erasedAt: new Date() } });
    expect(await maintainChats()).toMatchObject({ chatPeopleErased: 1 });
    expect(service().users.has(ctx.learner.id)).toBe(false);
    expect(await db.chatMessage.findFirst({ where: { chatId: ctx.chatId } })).toMatchObject({ body: "" });
    expect(await maintainChats()).toMatchObject({ chatPeopleErased: 0 });
  });
});

describe("a cohort's chat", () => {
  it("has its students and the instructors, with their own rights, and follows each person's access", async () => {
    const ctx = await cohortChat();
    const [first, second] = ctx.people;
    const everyone = [team(ctx.owner.id), student(first!.id), student(second!.id)].sort();
    expect(service().membersOf(ctx.chatId)).toEqual(everyone);

    await db.enrollmentGrant.updateMany({
      where: { enrollmentId: first!.enrollmentId },
      data: { revokedAt: new Date(), revokeReason: "REFUNDED" },
    });
    await syncChats({ userId: first!.id });
    expect(service().membersOf(ctx.chatId)).toEqual([team(ctx.owner.id), student(second!.id)].sort());
    // The others go on.
    expect(service().rooms.get(ctx.chatId)?.open).toBe(true);
  });

  it("ends a person's place on the day their access does, without anybody doing something", async () => {
    const ctx = await cohortChat(1);
    await db.enrollmentGrant.updateMany({
      where: { enrollmentId: ctx.people[0]!.enrollmentId },
      data: { expiresAt: new Date(Date.now() + 60 * MINUTE) },
    });
    await syncChats({ all: true });
    expect(service().membersOf(ctx.chatId)).toHaveLength(2);
    await syncChats({ all: true }, { now: new Date(Date.now() + 61 * MINUTE) });
    expect(service().membersOf(ctx.chatId)).toEqual([team(ctx.owner.id)]);
  });

  it("closes when the cohort is over, and opens again when its end moves", async () => {
    const ctx = await cohortChat(1);
    await db.cohort.update({ where: { id: ctx.cohort.id }, data: { endsAt: ago(MINUTE) } });
    await syncChats({ all: true });
    expect(service().rooms.get(ctx.chatId)?.open).toBe(false);
    expect(service().membersOf(ctx.chatId)).toHaveLength(2);
    await db.cohort.update({ where: { id: ctx.cohort.id }, data: { endsAt: new Date(Date.now() + DAY) } });
    await syncChats({ all: true });
    expect(service().rooms.get(ctx.chatId)?.open).toBe(true);
    expect((await chatOf({ cohortId: ctx.cohort.id })).closedAt).toBeNull();
  });

  it("goes on when the course is taken off sale, for the people who have it and a new instructor", async () => {
    const ctx = await cohortChat(1);
    const admin = await createUser({ role: "admin" });
    actAs(admin);
    const taken = await takeOffline({ itemType: "COURSE", itemId: ctx.course.id, reason: "Lesson 2 is copied from a book." });
    expect(taken?.serverError).toBeUndefined();
    const second = await createUser();
    await db.membership.create({ data: { organizationId: ctx.tenant.id, userId: second.id, role: "ORG_INSTRUCTOR" } });
    await db.courseInstructor.create({
      data: { organizationId: ctx.tenant.id, courseId: ctx.course.id, userId: second.id, position: 1 },
    });
    await syncChats({ all: true });
    const learner = ctx.people[0]!;
    expect(service().rooms.get(ctx.chatId)?.open).toBe(true);
    expect(service().membersOf(ctx.chatId)).toEqual([team(ctx.owner.id), team(second.id), student(learner.id)].sort());
    expect((await loadChatPage(ctx.chatId, learner.id, "STUDENT"))?.open).toBe(true);
  });

  it("has no one from the studio who does not teach the course, and none who left the team", async () => {
    const ctx = await cohortChat(1);
    const colleague = await createUser();
    await db.membership.create({ data: { organizationId: ctx.tenant.id, userId: colleague.id, role: "ORG_ADMIN" } });
    await syncChats({ all: true });
    expect(service().membersOf(ctx.chatId)).not.toContain(team(colleague.id));
    await db.membership.updateMany({
      where: { organizationId: ctx.tenant.id, userId: ctx.owner.id },
      data: { status: "SUSPENDED" },
    });
    await syncChats({ all: true });
    expect(service().membersOf(ctx.chatId)).toEqual([student(ctx.people[0]!.id)]);
  });
});

describe("keeping the service in step", () => {
  it("tries again after a failure, and lets go of the chat meanwhile", async () => {
    const ctx = await cohortChat(1);
    const late = await createUser();
    await enrol(late, ctx.course.id, { cohortId: ctx.cohort.id });
    service().failing.add("setMembers");
    expect(await syncChats({ all: true })).toEqual({ chatsSynced: 0, chatsFailed: 1 });
    service().failing.clear();
    expect(await syncChats({ all: true })).toEqual({ chatsSynced: 1, chatsFailed: 0 });
    expect(service().membersOf(ctx.chatId)).toContain(student(late.id));
    service().calls.length = 0;
    // Nothing to do, so nothing is asked.
    expect(await syncChats({ all: true })).toEqual({ chatsSynced: 0, chatsFailed: 0 });
    expect(service().calls).toEqual([]);
  });

  it("notices somebody who lost access while they were being added", async () => {
    const ctx = await projectChat();
    await db.chat.update({ where: { id: ctx.chatId }, data: { checkedAt: null } });
    service().during(async () => {
      await db.mentorAssignment.update({ where: { id: ctx.assignment.id }, data: { unassignedAt: new Date() } });
    });
    await syncChats({ all: true });
    expect(service().membersOf(ctx.chatId)).toEqual([student(ctx.learner.id)]);
  });

  it("once a day takes out who was added by hand and copies messages it never heard of", async () => {
    const ctx = await projectChat();
    const intruder = await createUser();
    const room = service().rooms.get(ctx.chatId)!;
    room.members.set(intruder.id, "TEAM");
    room.messages.push({
      ref: "lost",
      authorId: ctx.learner.id,
      body: "Its event was lost",
      announcement: false,
      sentAt: new Date(),
      deletedAt: null,
    });
    await syncChats({ all: true }, { now: new Date(Date.now() + 25 * 60 * MINUTE) });
    expect(service().membersOf(ctx.chatId)).not.toContain(team(intruder.id));
    expect(await db.chatMessage.count({ where: { providerRef: "lost" } })).toBe(1);
  });
});

describe("our own copy", () => {
  it("stores a message once, whatever is repeated and in any order", async () => {
    const ctx = await projectChat();
    const sentAt = ago(MINUTE);
    const deletedAt = new Date();
    await say(ctx.chatId, ctx.learner.id, { ref: "m", at: sentAt, deletedAt, body: "Taken back" });
    await say(ctx.chatId, ctx.learner.id, { ref: "m", at: sentAt, body: "Taken back" });
    await say(ctx.chatId, ctx.learner.id, { ref: "m", at: sentAt, body: "Taken back" });
    // The text is kept for a complaint, and it stays deleted.
    expect(await db.chatMessage.findMany({ select: { body: true, deletedAt: true } })).toEqual([
      { body: "Taken back", deletedAt },
    ]);
    // Two different events were handled, once each, and neither keeps the words.
    const events = await db.webhookEvent.findMany({ where: { provider: "STREAM" } });
    expect(events.map((e) => [e.status, e.rawBody])).toEqual([
      ["PROCESSED", ""],
      ["PROCESSED", ""],
    ]);
  });

  it("refuses a forged event and keeps nothing of it", async () => {
    const ctx = await projectChat();
    const { body } = service().sign({ type: "read", chatId: ctx.chatId, userId: ctx.learner.id, at: new Date() });
    expect(await receiveChatEvent(body, "0".repeat(64))).toBe("bad-signature");
    expect(await db.webhookEvent.count()).toBe(0);
  });

  it("handles an event later when the run that stored it died", async () => {
    const ctx = await projectChat();
    const { body } = service().sign({
      type: "message",
      chatId: ctx.chatId,
      message: { ref: "late", authorId: ctx.learner.id, body: "Hi", announcement: false, sentAt: new Date(), deletedAt: null },
    });
    await db.webhookEvent.create({
      data: { provider: "STREAM", eventRef: "e", eventType: "message.new", signatureValid: true, rawBody: body, receivedAt: ago(10 * MINUTE) },
    });
    expect(await retryChatEvents()).toEqual({ chatEventsRetried: 1 });
    expect(await db.chatMessage.count({ where: { providerRef: "late" } })).toBe(1);
    expect(await retryChatEvents()).toEqual({ chatEventsRetried: 0 });
  });

  it("goes with the chat after its time, but not while a report is open", async () => {
    const ctx = await projectChat();
    await say(ctx.chatId, ctx.learner.id);
    actAs(ctx.learner);
    await reportChat({ chatId: ctx.chatId, reason: "OTHER" });
    await db.chat.update({ where: { id: ctx.chatId }, data: { closedAt: ago((RETENTION.chats.days + 1) * DAY) } });
    expect(await maintainChats()).toMatchObject({ chatsDeleted: 0 });
    const admin = await createUser({ role: "admin" });
    actAs(admin);
    const { id: reportId } = await db.chatReport.findFirstOrThrow();
    await closeChatReport({ reportId });
    expect(await maintainChats()).toMatchObject({ chatsDeleted: 1 });
    expect(await db.chatMessage.count()).toBe(0);
    expect(service().rooms.has(ctx.chatId)).toBe(false);
  });
});

describe("being told about a message", () => {
  const noticesOf = (userId: string) => db.notification.count({ where: { userId, category: "DISCUSSION" } });
  const emailsFor = async (chatId: string, now = new Date()) =>
    (await unreadChatEmails(now)).filter((e) => e.aboutId === chatId).map((e) => ("userId" in e ? e.userId : null));

  it("sends one email for a chat that stays unread, without its words, and none within the hour", async () => {
    const ctx = await projectChat();
    await say(ctx.chatId, ctx.mentor.id, { at: ago(20 * MINUTE), body: "Secret words" });
    await say(ctx.chatId, ctx.mentor.id, { at: ago(15 * MINUTE) });
    await sweepReminders();
    await sweepReminders();
    // The project is also past its due date, which has an email of its own.
    const sent = mail.mock.calls.map(([m]) => m).filter((m) => m.subject.startsWith("New message"));
    expect(sent).toHaveLength(1);
    const message = sent[0]!;
    expect(message.to).toBe(ctx.learner.email);
    expect(message.text).toContain(`/learn/messages/${ctx.chatId}`);
    expect(message.text).not.toContain("Secret words");

    // Read, and something new comes within the hour: not yet.
    await readUntil(ctx.chatId, ctx.learner.id, ago(14 * MINUTE));
    await say(ctx.chatId, ctx.mentor.id, { at: ago(11 * MINUTE) });
    expect(await emailsFor(ctx.chatId)).toEqual([]);
    expect(await emailsFor(ctx.chatId, new Date(Date.now() + 61 * MINUTE))).toEqual([ctx.learner.id]);
  });

  it("stays quiet for who has read it, who muted the chat and who blocked the author", async () => {
    const ctx = await projectChat();
    const at = ago(20 * MINUTE);
    await say(ctx.chatId, ctx.mentor.id, { at });
    expect(await emailsFor(ctx.chatId)).toEqual([ctx.learner.id]);
    await readUntil(ctx.chatId, ctx.learner.id, new Date());
    expect(await emailsFor(ctx.chatId)).toEqual([]);
    // An older reading that arrives late does not make it unread again.
    await readUntil(ctx.chatId, ctx.learner.id, ago(DAY));
    expect(await emailsFor(ctx.chatId)).toEqual([]);

    await db.chatMember.updateMany({ where: { chatId: ctx.chatId }, data: { lastReadAt: null } });
    actAs(ctx.learner);
    await muteChat({ chatId: ctx.chatId, muted: true });
    expect(await emailsFor(ctx.chatId)).toEqual([]);
    await muteChat({ chatId: ctx.chatId, muted: false });
    await blockInChat({ chatId: ctx.chatId, userId: ctx.mentor.id, blocked: true });
    expect(await emailsFor(ctx.chatId)).toEqual([]);
    const before = await noticesOf(ctx.learner.id);
    await say(ctx.chatId, ctx.mentor.id);
    expect(await noticesOf(ctx.learner.id)).toBe(before);
  });

  it("reaches a cohort's students for an announcement of the teachers only", async () => {
    const ctx = await cohortChat(2);
    const [first, second] = ctx.people;
    await say(ctx.chatId, ctx.owner.id, { at: ago(21 * MINUTE) });
    await say(ctx.chatId, first!.id, { at: ago(20 * MINUTE), announcement: true });
    expect(await noticesOf(second!.id)).toBe(0);
    expect(await emailsFor(ctx.chatId)).toEqual([ctx.owner.id]);
    await say(ctx.chatId, ctx.owner.id, { at: ago(19 * MINUTE), announcement: true });
    expect(await noticesOf(second!.id)).toBe(1);
    expect((await emailsFor(ctx.chatId)).sort()).toEqual([first!.id, second!.id].sort());
  });

  it("shows how much is unread in the list", async () => {
    const ctx = await projectChat();
    await say(ctx.chatId, ctx.mentor.id);
    expect(await listChats(ctx.learner.id, "STUDENT")).toMatchObject([
      { id: ctx.chatId, unread: 1, others: [ctx.mentor.name] },
    ]);
    expect(await listChats(ctx.mentor.id, "TEAM", { kind: "PROJECT" })).toMatchObject([{ unread: 0 }]);
    expect(await listChats(ctx.mentor.id, "STUDENT")).toEqual([]);
  });
});

describe("reports and staff", () => {
  it("lets staff read a chat only for an open report or complaint, and records each time", async () => {
    const ctx = await projectChat();
    const ref = await say(ctx.chatId, ctx.mentor.id, { body: "Pay me outside" });
    const admin = await createUser({ role: "admin" });
    const other = await projectChat();

    actAs(ctx.learner);
    expect((await reportChat({ chatId: other.chatId, reason: "SPAM" }))?.serverError).toMatch(/isn't open/);
    expect((await reportChat({ chatId: ctx.chatId, messageRef: ref, reason: "OFF_PLATFORM" }))?.data).toEqual({ ok: true });
    const report = await db.chatReport.findFirstOrThrow();
    expect((await readChatAsStaff({ chatId: ctx.chatId, reason: { reportId: report.id } }))?.data).toBeUndefined();

    actAs(admin);
    const reads = () => db.auditLog.count({ where: { action: "chat.read_by_staff", actorId: admin.id } });
    // A report opens its own chat and no other.
    expect((await readChatAsStaff({ chatId: other.chatId, reason: { reportId: report.id } }))?.serverError).toMatch(/no open report/);
    expect(await reads()).toBe(0);
    const read = await readChatAsStaff({ chatId: ctx.chatId, reason: { reportId: report.id } });
    expect(read?.data).toMatchObject([{ body: "Pay me outside", providerRef: ref }]);
    expect(await reads()).toBe(1);

    await removeChatMessage({ chatId: ctx.chatId, messageRef: ref, reason: { reportId: report.id } });
    expect(await db.chatMessage.findUniqueOrThrow({ where: { providerRef: ref } })).toMatchObject({
      body: "Pay me outside",
      deletedAt: expect.any(Date),
    });
    await closeChatReport({ reportId: report.id });
    expect((await readChatAsStaff({ chatId: ctx.chatId, reason: { reportId: report.id } }))?.serverError).toMatch(/no open report/);

    const complaint = await db.complaint.create({
      data: {
        number: "C-1",
        kind: "LEARNING",
        userId: ctx.learner.id,
        name: ctx.learner.name,
        email: ctx.learner.email,
        text: "About my mentor",
        acknowledgeBy: new Date(),
        resolveBy: new Date(),
      },
    });
    const reason = { complaintId: complaint.id };
    expect((await readChatAsStaff({ chatId: ctx.chatId, reason }))?.data).toHaveLength(1);
    expect((await readChatAsStaff({ chatId: other.chatId, reason }))?.serverError).toMatch(/no open report/);
    expect(await reads()).toBe(2);
  });

  it("warns staff once at 70 percent of the monthly limit, and counts each person once", async () => {
    const ctx = await projectChat();
    const admin = await createUser({ role: "admin" });
    const warnings = () => db.notification.count({ where: { userId: admin.id, title: { contains: "monthly limit" } } });
    expect(await maintainChats()).toMatchObject({ chatUsersThisMonth: 0 });
    actAs(ctx.learner);
    await connectChat({ chatId: ctx.chatId });
    await connectChat({ chatId: ctx.chatId });
    expect(await maintainChats()).toMatchObject({ chatUsersThisMonth: 1 });
    expect(await warnings()).toBe(0);
    const people = await db.user.createManyAndReturn({
      data: Array.from({ length: 699 }, (_, i) => ({ name: "P", email: `p${i}@example.test` })),
      select: { id: true },
    });
    await db.chatAccount.createMany({ data: people.map((p) => ({ userId: p.id, lastConnectedAt: new Date() })) });
    await maintainChats();
    await maintainChats();
    expect(await warnings()).toBe(1);
  });

  it("only an admin can set the service up", async () => {
    actAs(await createUser());
    expect((await setUpChat())?.serverError).toMatch(/Admin/);
    actAs(await createUser({ role: "admin" }));
    expect((await setUpChat())?.data).toEqual({ ok: true });
    expect(service().calls).toEqual(["applySettings http://localhost:3000/api/webhooks/stream"]);
    expect(await db.featureFlag.findUniqueOrThrow({ where: { key: "chat" } })).toMatchObject({ enabled: true });
  });
});

describe("the database", () => {
  it("refuses a chat for nothing or for two things, one of another organization, and a second one", async () => {
    const project = await projectChat();
    const cohort = await cohortChat(1);
    const refused = async (data: { organizationId: string; projectRunId?: string; cohortId?: string }) =>
      databaseMessage(await db.chat.create({ data }).catch((err: unknown) => err));
    expect(await refused({ organizationId: project.tenant.id })).toMatch(/chats_exactly_one_subject/);
    expect(
      await refused({ organizationId: project.tenant.id, projectRunId: project.runId, cohortId: cohort.cohort.id }),
    ).toMatch(/chats_/);
    expect(await refused({ organizationId: project.tenant.id, cohortId: cohort.cohort.id })).toMatch(/foreign key|cohort_id/i);
    await expect(
      db.chat.create({ data: { organizationId: project.tenant.id, projectRunId: project.runId } }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});
