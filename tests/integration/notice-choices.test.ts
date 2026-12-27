import { beforeEach, describe, expect, it, vi } from "vitest";

import { createCheckout } from "@/actions/checkout";
import { chooseNotice, markAllNotificationsRead, markNotificationRead } from "@/actions/notifications";
import { GET as unread } from "@/app/api/notifications/unread/route";
import { POST as unsubscribe } from "@/app/api/unsubscribe/route";
import { publishNotice, recordConsent } from "@/lib/consent";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { RETRY_AFTER_MINUTES } from "@/lib/email/outbox";
import { notify, type Notice } from "@/lib/notices";
import { loadChoices, whoGets } from "@/lib/notices/choices";
import { NOTICE_KINDS, type NoticeKind, ruleOf } from "@/lib/notices/kinds";
import { stopToken } from "@/lib/notices/stop-links";
import { emailStaff } from "@/lib/observability/staff-notice";
import { sweepReminders } from "@/lib/reminders";

import { createCohort, createCourse, createTenant, createUser, enrol } from "./support/fixtures";
import { actAs } from "./support/session";

/** What people chose about notices and email, and that it holds everywhere (issue #54, part 1). */

const MINUTE = 60_000;
const mail = vi.mocked(sendEmail);
const recipients = () => mail.mock.calls.map(([message]) => message.to).sort();
const fromNow = (minutes: number) => new Date(Date.now() + minutes * MINUTE);

beforeEach(() => {
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
});

/** A class in 50 minutes with these many students, whose reminder is due now. */
async function upcomingClass(students: number) {
  const { tenant, owner } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const cohort = await createCohort(course);
  const people = [];
  for (let i = 0; i < students; i += 1) {
    const user = await createUser();
    await enrol(user, course.id, { cohortId: cohort.id });
    people.push(user);
  }
  await db.liveSession.create({
    data: {
      organizationId: tenant.id,
      purpose: "COHORT_CLASS",
      courseId: course.id,
      cohortId: cohort.id,
      title: "Indexes",
      scheduledStartAt: fromNow(50),
      scheduledEndAt: fromNow(110),
      hostId: owner.id,
      joinUrl: "https://meet.example.test/x",
    },
  });
  return people;
}

const press = (token: string) =>
  unsubscribe(
    new Request("http://localhost/api/unsubscribe", { method: "POST", body: new URLSearchParams({ token }) }),
  );
const notice = (userId: string, kind: Notice["kind"]): Notice => {
  const words = { userId, category: "PROJECT" as const, title: kind };
  return kind === "class-change" || kind === "cohort-change"
    ? { ...words, kind, startsAt: fromNow(600) }
    : { ...words, kind };
};
const titles = async (userId: string) =>
  (await db.notification.findMany({ where: { userId } })).map((n) => n.title).sort();

describe("a choice on the account page", () => {
  it("is stored only while it differs from the default, and only for the person who made it", async () => {
    const [person, other] = [await createUser(), await createUser()];
    actAs(person);
    const choose = (on: boolean) => chooseNotice({ kind: "chat-message", channel: "APP", on });
    await choose(false);
    await choose(false);
    expect(await db.noticePreference.findMany()).toMatchObject([
      { userId: person.id, kind: "chat-message", channel: "APP", enabled: false, changedFrom: "PAGE" },
    ]);
    const tell = () => notify(db, [person, other].map(({ id }) => notice(id, "chat-message")));
    expect(await tell()).toBe(1);
    expect(await titles(other.id)).toEqual(["chat-message"]);
    // The other way is not touched.
    expect(await whoGets("chat-message", "EMAIL", [person.id])).toEqual(new Set([person.id]));

    await choose(true);
    expect(await db.noticePreference.count()).toBe(0);
    expect(await tell()).toBe(2);
  });

  it("is refused for what cannot be switched off", async () => {
    actAs(await createUser());
    for (const [kind, channel] of [
      ["payment", "EMAIL"],
      ["result", "APP"],
      ["due-soon", "APP"],
      ["news", "EMAIL"],
    ] as const) {
      expect((await chooseNotice({ kind, channel, on: false }))?.serverError, kind).toMatch(/always/);
    }
    expect((await chooseNotice({ kind: "no-such-kind", channel: "APP", on: false }))?.validationErrors).toBeDefined();
    expect(await db.noticePreference.count()).toBe(0);
  });
});

describe("a reminder that is switched off", () => {
  it("is not queued, and others still get theirs", async () => {
    const [off, on] = await upcomingClass(2);
    actAs(off!);
    await chooseNotice({ kind: "class-reminder", channel: "EMAIL", on: false });
    expect(await sweepReminders()).toMatchObject({ queued: 1, sent: 1 });
    expect(recipients()).toEqual([on!.email]);
  });

  it("is not sent when it already waits in the outbox, and is when it is switched on in time", async () => {
    const [person] = await upcomingClass(1);
    mail.mockRejectedValueOnce(new Error("timed out"));
    await sweepReminders();
    expect(await db.outboxEmail.count({ where: { status: "PENDING" } })).toBe(1);
    mail.mockClear();

    expect((await press(stopToken({ userId: person!.id, kind: "class-reminder" }))).status).toBe(303);
    const retry = RETRY_AFTER_MINUTES[0] + 1;
    expect(await sweepReminders(fromNow(retry))).toMatchObject({ sent: 0 });
    expect(mail).not.toHaveBeenCalled();

    actAs(person!);
    await chooseNotice({ kind: "class-reminder", channel: "EMAIL", on: true });
    expect(await sweepReminders(fromNow(retry + 11))).toMatchObject({ sent: 1 });
  });
});

describe("the link in an email", () => {
  it("carries the way to stop it, which changes one kind of one person", async () => {
    const [person, other] = await upcomingClass(2);
    await sweepReminders();
    const { kind, stop } = mail.mock.calls.find(([m]) => m.to === person!.email)![0];
    expect(kind).toBe("class-reminder");
    const token = stop!.page!.split("/unsubscribe/")[1]!;

    // Someone else's id with this signature does nothing.
    expect((await press(token.replace(person!.id, other!.id))).status).toBe(400);
    expect(await db.noticePreference.count()).toBe(0);

    expect((await unsubscribe(new Request(stop!.oneClick, { method: "POST" }))).status).toBe(200);
    expect(await press(token)).toMatchObject({ status: 303 });
    expect(await db.noticePreference.findMany()).toMatchObject([
      { userId: person!.id, kind: "class-reminder", channel: "EMAIL", enabled: false, changedFrom: "EMAIL_LINK" },
    ]);
  });

  it("answers the same for an account that is gone", async () => {
    const gone = stopToken({ userId: crypto.randomUUID(), kind: "due-soon" });
    expect((await press(gone)).status).toBe(303);
  });
});

describe("what always arrives", () => {
  it("arrives whatever the switches say: a receipt, a result and a late project", async () => {
    const person = await createUser();
    // Rows that the site itself refuses to write.
    await db.noticePreference.createMany({
      data: (Object.keys(NOTICE_KINDS) as NoticeKind[]).flatMap((kind) =>
        (["APP", "EMAIL"] as const).map((channel) => ({
          userId: person.id,
          kind,
          channel,
          enabled: false,
          changedFrom: "PAGE" as const,
        })),
      ),
    });
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id, { priceMinor: 0n });
    actAs(person);
    await createCheckout({ freeItem: { courseId: course.id } });
    expect(mail.mock.calls.map(([m]) => [m.to, m.kind])).toEqual([[person.email, "payment"]]);
    await notify(db, [
      notice(person.id, "result"),
      notice(person.id, "project-change"),
      notice(person.id, "chat-message"),
    ]);
    expect(await titles(person.id)).toEqual(["You're enrolled", "project-change", "result"]);
    for (const { kind, ways } of await loadChoices(person.id)) {
      for (const { channel, rule, on } of ways) {
        expect(on, `${kind} ${channel}`).toBe(rule === "always");
        expect((await whoGets(kind, channel, [person.id])).has(person.id)).toBe(ruleOf(kind, channel) === "always");
      }
    }
  });
});

describe("news and offers", () => {
  it("are off until the person agrees, and the link takes the agreement back", async () => {
    const person = await createUser();
    const gets = async () => (await whoGets("news", "EMAIL", [person.id])).has(person.id);
    expect(await gets()).toBe(false);
    const { id } = await publishNotice({ purpose: "MARKETING_EMAIL", body: "May we write?" });
    await recordConsent(db, {
      userId: person.id,
      purpose: "MARKETING_EMAIL",
      noticeVersionId: id,
      decision: "GRANTED",
      recordedAt: fromNow(-1),
    });
    expect(await gets()).toBe(true);
    expect((await press(stopToken({ userId: person.id, kind: "news" }))).status).toBe(303);
    expect(await gets()).toBe(false);
  });
});

describe("a person who was erased or banned", () => {
  it.each([{ banned: true }, { erasedAt: new Date() }])("gets no reminders and no staff mail: %o", async (state) => {
    const [person] = await upcomingClass(1);
    const admin = await createUser({ role: "admin" });
    mail.mockRejectedValueOnce(new Error("timed out"));
    await sweepReminders();
    mail.mockClear();
    await db.user.updateMany({ where: { id: { in: [person!.id, admin.id] } }, data: state });

    await sweepReminders(fromNow(RETRY_AFTER_MINUTES[0] + 1));
    await emailStaff({ subject: "S", text: "T", key: "k" });
    expect(mail).not.toHaveBeenCalled();
    const kinds = (Object.keys(NOTICE_KINDS) as NoticeKind[]).filter((kind) => ruleOf(kind, "APP"));
    await notify(db, kinds.map((kind) => notice(person!.id, kind as Notice["kind"])));
    // Money and complaints go on for a banned person. An erased one gets nothing.
    const still = "banned" in state ? ["case", "payment"] : [];
    expect(await titles(person!.id)).toEqual(still);
    for (const kind of ["case", "payment", "result"] as const) {
      expect((await whoGets(kind, "EMAIL", [person!.id])).has(person!.id), kind).toBe(still.includes(kind));
    }
  });
});

describe("the number of unread notices", () => {
  const count = async () => ((await (await unread()).json()) as { count: number }).count;

  it("counts a person's own, no further than it shows, and falls when they are read", async () => {
    const [person, other] = [await createUser(), await createUser()];
    await notify(db, [
      ...Array.from({ length: 12 }, () => notice(person.id, "result")),
      notice(other.id, "result"),
    ]);
    actAs(person);
    expect(await count()).toBe(10);
    await markAllNotificationsRead({});
    expect(await count()).toBe(0);
    actAs(other);
    expect(await count()).toBe(1);
  });

  it("falls by one when one is read, and nobody can read another person's", async () => {
    const [person, other] = [await createUser(), await createUser()];
    await notify(db, [notice(person.id, "result"), notice(person.id, "studio")]);
    const { id } = await db.notification.findFirstOrThrow({ where: { userId: person.id } });
    actAs(other);
    await markNotificationRead({ id });
    actAs(person);
    expect(await count()).toBe(2);
    await markNotificationRead({ id });
    expect(await count()).toBe(1);
  });

  it("is for people who are signed in", async () => {
    actAs(null);
    expect((await unread()).status).toBe(401);
  });

  it("is read from an index that holds only what is unread", async () => {
    const [index] = await db.$queryRaw<Array<{ indexdef: string }>>`
      SELECT indexdef FROM pg_indexes WHERE indexname = 'notifications_unread_idx'`;
    expect(index?.indexdef).toMatch(/\(user_id\) WHERE \(read_at IS NULL\)/);
  });
});
