import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real quiet hours of everybody, which the other tests switch off (setup.ts).
vi.mock("@/lib/notices/quiet-hours", async (original) => original());

import { chooseNotice, chooseQuietHours } from "@/actions/notifications";
import { POST as unsubscribe } from "@/app/api/unsubscribe/route";
import { env } from "@/env";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import {
  DAILY_EMAIL_LIMIT,
  DIRECT_MAIL_RESERVE,
  EVENT_DAILY_LIMIT,
  type NewReminder,
  PATIENT_DAILY_LIMIT,
  queueEmails,
  REFUND_DAILY_LIMIT,
  type ReminderKind,
  RETRY_AFTER_MINUTES,
  sendDueEmails,
  SUMMARY_KIND,
} from "@/lib/email/outbox";
import { EmailRefusedError } from "@/lib/email/refused";
import { istDay, istDayStart } from "@/lib/ist";
import { setQuietHours } from "@/lib/notices/settings";
import { askNow, sweepReminders } from "@/lib/reminders";

import { databaseMessage } from "./support/database-error";
import { createCohort, createCourse, createTenant, createUser, enrol } from "./support/fixtures";
import { actAs } from "./support/session";

/** Quiet hours and the daily summary (issue #54, part 2). The clock stands still where a test puts it. */

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const SHARE = DAILY_EMAIL_LIMIT - DIRECT_MAIL_RESERVE;
const mail = vi.mocked(sendEmail);
const recipients = () => mail.mock.calls.map(([message]) => message.to);
const subjects = () => mail.mock.calls.map(([message]) => message.subject);

/** A day soon: the first one is tomorrow in India. */
let firstDay: number;
/** Puts the clock on this time in India. */
function clockAt(time: string, day = 0) {
  const [hour, minute] = time.split(":").map(Number);
  vi.setSystemTime(new Date(istDayStart(firstDay + day, hour).getTime() + minute! * MINUTE));
}

beforeEach(() => {
  firstDay = istDay(new Date()) + 1;
  // Only the clock: the database client needs its timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
});
afterEach(() => void vi.useRealTimers());

const email = (userId: string, more: Partial<NewReminder> = {}): NewReminder => ({
  aboutId: randomUUID(),
  aboutAt: new Date(),
  userId,
  dueAt: new Date(),
  usefulUntil: new Date(Date.now() + DAY),
  subject: "Subject",
  text: "Read it: http://localhost:3000/learn",
  ...more,
});
const queue = (kind: ReminderKind, userId: string, more?: Partial<NewReminder>) =>
  queueEmails(kind, [email(userId, more)]);
const always = async () => true;
const send = () => sendDueEmails(always);
const manyUsers = (count: number) =>
  db.user.createManyAndReturn({
    data: Array.from({ length: count }, () => ({ name: "Many", email: `${randomUUID()}@example.test` })),
  });
const waiting = () => db.outboxEmail.count({ where: { status: "PENDING" } });

describe("quiet hours", () => {
  it("hold back what can wait until eight in the morning, and then it goes out once", async () => {
    const person = await createUser();
    clockAt("23:00");
    await queue("chat-unread", person.id);
    expect(await send()).toMatchObject({ sent: 0 });
    clockAt("07:59", 1);
    expect(await send()).toMatchObject({ sent: 0 });
    clockAt("08:00", 1);
    expect(await send()).toMatchObject({ sent: 1 });
    expect(await send()).toMatchObject({ sent: 0 });
    expect(recipients()).toEqual([person.email]);
  });

  it("are the person's own: other times, none, and their time zone if it exists", async () => {
    const [plain, off, late, abroad, nonsense] = await Promise.all([1, 2, 3, 4, 5].map(() => createUser()));
    await setQuietHours(off!.id, null);
    await setQuietHours(late!.id, { from: 60, until: 600 });
    await db.user.update({ where: { id: abroad!.id }, data: { timezone: "America/New_York" } });
    await db.user.update({ where: { id: nonsense!.id }, data: { timezone: "Mars/Olympus" } });
    clockAt("23:00");
    for (const person of [plain, off, late, abroad, nonsense]) await queue("chat-unread", person!.id);
    await send();
    expect(new Set(recipients())).toEqual(new Set([off!.email, late!.email, abroad!.email]));
    clockAt("08:00", 1);
    await send();
    expect(new Set(recipients().slice(3))).toEqual(new Set([plain!.email, nonsense!.email]));
  });

  it("changed at night count at once, also for what waits already", async () => {
    const person = await createUser();
    clockAt("23:00");
    await queue("chat-unread", person.id);
    await send();
    actAs(person);
    await chooseQuietHours({ quiet: { from: 60, until: 420 } });
    expect(await send()).toMatchObject({ sent: 1 });
  });

  it("cannot be so long that an email would never go out", async () => {
    const person = await createUser();
    actAs(person);
    expect((await chooseQuietHours({ quiet: { from: 0, until: 961 } }))?.serverError).toMatch(/16 hours/);
    expect((await chooseQuietHours({ quiet: { from: 60, until: 60 } }))?.serverError).toBeDefined();
    expect(await db.noticeSettings.count()).toBe(0);
    for (const [quietFrom, quietUntil] of [[0, 961], [60, 60], [60, null], [-1, 60], [0, 1440]] as const) {
      const refused = await db.noticeSettings
        .create({ data: { userId: person.id, quietFrom, quietUntil } })
        .catch((err: unknown) => err);
      expect(databaseMessage(refused), `${quietFrom} to ${quietUntil}`).toContain("notice_settings_quiet_hours_valid");
    }
  });

  it("do not hold back a class within the hour, but a kickoff in the afternoon", async () => {
    const { tenant, owner } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const cohort = await createCohort(course);
    const student = await createUser();
    await enrol(student, course.id, { cohortId: cohort.id });
    clockAt("08:30", 1);
    const scheduledStartAt = new Date();
    await db.liveSession.create({
      data: {
        organizationId: tenant.id,
        purpose: "COHORT_CLASS",
        courseId: course.id,
        cohortId: cohort.id,
        title: "Early",
        scheduledStartAt,
        scheduledEndAt: new Date(scheduledStartAt.getTime() + 60 * MINUTE),
        hostId: owner.id,
        joinUrl: "https://meet.example.test/x",
      },
    });
    clockAt("07:20", 1);
    await sweepReminders();
    expect(recipients()).toEqual([student.email]);
    await queue("kickoff", owner.id, { usefulUntil: new Date(Date.now() + 9 * 60 * MINUTE) });
    expect(await send()).toMatchObject({ sent: 0 });
    clockAt("08:00", 1);
    expect(await send()).toMatchObject({ sent: 1 });
  });

  it("do not hold back an email that would come too late", async () => {
    const person = await createUser();
    clockAt("05:30", 1);
    await queue("review-due", person.id, { usefulUntil: new Date(Date.now() + 160 * MINUTE) });
    expect(await send()).toMatchObject({ sent: 1 });
  });

  it("do not hold back the question that somebody waits for, but the message about the course", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const entry = { productId: course.id, waiterKey: randomUUID() };
    clockAt("23:00");
    const { id } = await db.productInterest.create({ data: { ...entry, email: "typed@example.test" } });
    await askNow(entry.waiterKey);
    expect(recipients()).toEqual(["typed@example.test"]);
    // An address without an account has the quiet hours of everybody.
    const { aboutId, aboutAt, dueAt, usefulUntil, subject, text } = email("");
    await queueEmails("notify-me", [{ aboutId, aboutAt, dueAt, usefulUntil, subject, text, interestId: id }]);
    await send();
    expect(mail).toHaveBeenCalledTimes(1);
    clockAt("08:00", 1);
    await send();
    expect(mail).toHaveBeenCalledTimes(2);
  });
});

describe("the end of the quiet hours for many people at once", () => {
  it("does not touch 200 people whose class is at half past eight: they were told before", async () => {
    const people = await manyUsers(200);
    clockAt("23:00");
    for (const { id } of people.slice(0, 40)) await queue("chat-unread", id);
    await send();
    clockAt("07:15", 1);
    const startsAt = new Date(Date.now() + 75 * MINUTE);
    await queueEmails("live-class", people.map(({ id }) => email(id, { subject: "Class", usefulUntil: startsAt })));
    await queue("refund-sent", people[0]!.id, { subject: "Refund" });
    // The day's share is what it is, and all of it goes to the class.
    expect(await send()).toMatchObject({ sent: SHARE, limitReached: true });
    expect(new Set(subjects())).toEqual(new Set(["Class"]));
    clockAt("08:00", 1);
    await send();
    // A refund has its own share. The reserve of codes and receipts is not touched.
    expect(subjects().slice(SHARE)).toEqual(["Refund"]);
  });

  it("sends the reminders of a class first, and then what waited, within the day's share", async () => {
    const [night, students] = [await manyUsers(40), await manyUsers(40)];
    clockAt("23:00");
    await queueEmails("chat-unread", night.slice(0, 5).map(({ id }) => email(id)));
    await queueEmails("project-due", night.slice(5).map(({ id }) => email(id, { subject: "Due", usefulUntil: new Date(Date.now() + 601 * MINUTE) })));
    await send();
    expect(mail).not.toHaveBeenCalled();
    clockAt("08:00", 1);
    await queueEmails("live-class", students.map(({ id }) => email(id, { subject: "Class", usefulUntil: new Date(Date.now() + 75 * MINUTE) })));
    await Promise.all([send(), send()]);
    expect(mail).toHaveBeenCalledTimes(SHARE);
    expect(subjects().slice(0, 38).every((subject) => subject === "Class")).toBe(true);
    expect(subjects().filter((subject) => subject === "Class")).toHaveLength(40);
  });
});

describe("many refunds on one day", () => {
  it("come after the results, and leave places for more of them", async () => {
    const people = await manyUsers(EVENT_DAILY_LIMIT + 3);
    clockAt("14:00");
    // The refunds came first, so without a rule they would go first.
    await queueEmails("refund-sent", people.slice(3).map(({ id }) => email(id, { subject: "Refund", usefulUntil: new Date(Date.now() + 600 * MINUTE) })));
    await queueEmails("final-marking", people.slice(0, 2).map(({ id }) => email(id, { subject: "Result" })));
    await Promise.all([send(), send()]);
    expect(subjects().slice(0, 1)).toEqual(["Result"]);
    expect(subjects().filter((s) => s === "Result")).toHaveLength(2);
    expect(subjects().filter((s) => s === "Refund")).toHaveLength(REFUND_DAILY_LIMIT);
    await queueEmails("final-marking", [email(people[2]!.id, { subject: "Result" })]);
    await send();
    expect(subjects().at(-1)).toBe("Result");
  });
});

describe("the daily summary", () => {
  /** Somebody who chose it, at two in the afternoon. */
  async function daily() {
    const person = await createUser();
    clockAt("14:00");
    actAs(person);
    expect((await chooseNotice({ kind: "daily-summary", channel: "EMAIL", on: true }))?.data?.ok).toBe(true);
    return person;
  }
  const page = (path: string) => `http://localhost:3000${path}`;
  const line = (subject: string, path: string, more: Partial<NewReminder> = {}) => ({
    subject,
    text: `Words.\n\nOpen: ${page(path)}`,
    ...more,
  });
  const press = (stopPage: string) =>
    unsubscribe(
      new Request("http://localhost/api/unsubscribe", {
        method: "POST",
        body: new URLSearchParams({ token: stopPage.split("/unsubscribe/")[1]! }),
      }),
    );

  it("is one email at eight with a link for each thing, and counts as one", async () => {
    const [person, other] = [await daily(), await createUser()];
    await queue("final-marking", person.id, line("Result", "/learn/projects/1"));
    await queue("chat-unread", person.id, line("Chat", "/learn/messages/2"));
    await queue("chat-unread", other.id, { subject: "Single" });
    await send();
    expect(subjects()).toEqual(["Single"]);
    clockAt("07:59", 1);
    await send();
    expect(mail).toHaveBeenCalledTimes(1);

    clockAt("08:00", 1);
    expect(await send()).toMatchObject({ sent: 1 });
    const [message] = mail.mock.calls[1]!;
    expect(message).toMatchObject({ to: person.email, kind: SUMMARY_KIND, subject: "Your daily summary: 2 messages" });
    for (const part of ["Result", page("/learn/projects/1"), "Chat", page("/learn/messages/2")]) {
      expect(message.text).toContain(part);
    }
    const used = await db.outboxEmail.count({ where: { summaryId: null, lastAttemptAt: { gte: new Date() } } });
    expect(used).toBe(1);
    expect(await db.outboxEmail.count({ where: { userId: person.id, status: "SENT" } })).toBe(3);
    clockAt("08:15", 1);
    await send();
    clockAt("08:00", 2);
    await send();
    expect(mail).toHaveBeenCalledTimes(2);
  });

  it("is not sent when it would be empty: nothing waits, or all was read, switched off or lost its use", async () => {
    const person = await daily();
    await queue("chat-unread", person.id);
    await queue("review-request", person.id, { subject: "Not wanted any more" });
    await queue("project-due", person.id, { noticeKey: "read-in-the-app" });
    // Of use until half an hour after the summary, which comes late today.
    await queue("review-due", person.id, { usefulUntil: new Date(Date.now() + 1_110 * MINUTE) });
    await send();
    await db.notification.create({
      data: { userId: person.id, category: "PROJECT", title: "Due", dedupeKey: "read-in-the-app", readAt: new Date() },
    });
    await chooseNotice({ kind: "chat-message", channel: "EMAIL", on: false });
    clockAt("08:45", 1);
    await sendDueEmails(async ({ kind }) => kind !== "review-request");
    expect(mail).not.toHaveBeenCalled();
    expect(await db.outboxEmail.count({ where: { kind: SUMMARY_KIND } })).toBe(0);
    expect(await db.outboxEmail.count({ where: { kind: { in: ["project-due", "review-due"] }, status: "EXPIRED" } })).toBe(2);
  });

  it("leaves out what was read, and keeps what was not", async () => {
    const person = await daily();
    await queue("project-due", person.id, { subject: "Read", noticeKey: "a" });
    await queue("project-past-due", person.id, { subject: "Unread", noticeKey: "b" });
    await send();
    const notice = { userId: person.id, category: "PROJECT" as const, title: "Due" };
    await db.notification.createMany({
      data: [{ ...notice, dedupeKey: "a", readAt: new Date() }, { ...notice, dedupeKey: "b" }],
    });
    clockAt("08:00", 1);
    await send();
    expect(mail.mock.calls[0]![0].text).toContain("Unread");
    expect(mail.mock.calls[0]![0].text).not.toContain("Read\n");
  });

  it("does not hold back a class that starts soon", async () => {
    const person = await daily();
    await queue("live-class", person.id, { usefulUntil: new Date(Date.now() + 50 * MINUTE) });
    expect(await send()).toMatchObject({ sent: 1 });
  });

  it("is sent once by two jobs at the same time", async () => {
    const person = await daily();
    await queue("chat-unread", person.id);
    await queue("project-due", person.id);
    await send();
    clockAt("08:00", 1);
    await Promise.all([send(), send(), send()]);
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it("is tried again with the same words after a failure", async () => {
    const person = await daily();
    await queue("chat-unread", person.id);
    await send();
    clockAt("08:00", 1);
    mail.mockRejectedValueOnce(new Error("timed out"));
    await send();
    clockAt(`08:${RETRY_AFTER_MINUTES[0] + 1}`, 1);
    await send();
    expect(mail).toHaveBeenCalledTimes(2);
    expect(mail.mock.calls[1]).toEqual(mail.mock.calls[0]);
    // What comes later has its own morning.
    clockAt("09:00", 1);
    await queue("project-due", person.id, { subject: "Later" });
    await send();
    expect(mail).toHaveBeenCalledTimes(2);
    clockAt("08:00", 2);
    await send();
    expect(mail.mock.calls[2]![0].text).toContain("Later");
  });

  /** The first try of a summary fails: the provider said no, or nobody knows. */
  async function failedSummary(outcome: "refused" | "unknown") {
    const person = await daily();
    await queue("chat-unread", person.id, { subject: "Chat" });
    await queue("refund-sent", person.id, { subject: "Refund" });
    await send();
    clockAt("08:00", 1);
    mail.mockRejectedValueOnce(outcome === "refused" ? new EmailRefusedError("no") : new Error("timed out"));
    await send();
    expect(subjects()).toEqual(["Your daily summary: 2 messages"]);
    return person;
  }
  const nextTry = () => clockAt(`08:${RETRY_AFTER_MINUTES[0] + 1}`, 1);
  const stopChat = (person: Awaited<ReturnType<typeof daily>>) => {
    actAs(person);
    return chooseNotice({ kind: "chat-message", channel: "EMAIL", on: false });
  };

  it("refused for good gives a result back when its first line is of no use, and the result still arrives", async () => {
    const person = await daily();
    await queue("project-due", person.id, { usefulUntil: new Date(Date.now() + 19 * 60 * MINUTE) });
    await queue("final-marking", person.id, { subject: "Result" });
    await send();
    clockAt("08:00", 1);
    mail.mockRejectedValueOnce(new EmailRefusedError("no"));
    await send();
    clockAt("09:30", 1);
    await send();
    expect(subjects().slice(1)).toEqual(["Result"]);
  });

  it("that may have arrived is only tried as it is, and its lines never go by themselves", async () => {
    await failedSummary("unknown");
    mail.mockRejectedValue(new Error("timed out"));
    for (const time of ["08:11", "08:42", "10:43", "13:00", "16:44", "17:00", "20:00"]) {
      clockAt(time, 1);
      await send();
    }
    // Its last line is of use until two.
    expect(mail).toHaveBeenCalledTimes(4);
    expect(new Set(mail.mock.calls.map((call) => JSON.stringify(call))).size).toBe(1);
    expect(await db.outboxEmail.count({ where: { status: "FAILED" } })).toBe(3);
  });

  it("goes out no more after a choice to stop: the rest goes alone if it certainly did not arrive", async () => {
    const person = await failedSummary("refused");
    await stopChat(person);
    nextTry();
    await send();
    expect(subjects().slice(1)).toEqual(["Refund"]);
  });

  it("goes out no more after a choice to stop, and nothing alone, if it may have arrived", async () => {
    const person = await failedSummary("unknown");
    await stopChat(person);
    for (const time of ["08:11", "10:43", "20:00"]) {
      clockAt(time, 1);
      await send();
    }
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it("that is ended between two tries is not sent, and its lines come alone when that is safe", async () => {
    const person = await failedSummary("refused");
    actAs(person);
    await chooseNotice({ kind: "daily-summary", channel: "EMAIL", on: false });
    nextTry();
    await send();
    expect(subjects().slice(1).sort()).toEqual(["Chat", "Refund"]);
  });

  it.each(["refused", "unknown"] as const)("%s gives a refund to a person who is blocked meanwhile, alone", async (outcome) => {
    const person = await failedSummary(outcome);
    await db.user.update({ where: { id: person.id }, data: { banned: true } });
    nextTry();
    await send();
    expect(subjects().slice(1)).toEqual(["Refund"]);
  });

  it("is never for a blocked person: what may reach them goes alone, with its full text", async () => {
    const person = await daily();
    const text = `Why: more than half was completed. If you don't agree, write to us: ${env.NEXT_PUBLIC_APP_URL}/complaints`;
    await queue("refund-refused", person.id, { subject: "Refused before", text });
    await queue("chat-unread", person.id, { subject: "Chat" });
    await send();
    expect(mail).not.toHaveBeenCalled();
    await db.user.update({ where: { id: person.id }, data: { banned: true } });
    await queue("refund-refused", person.id, { subject: "Refused after", text });
    await send();
    expect(subjects()).toEqual(["Refused after"]);
    clockAt("08:00", 1);
    await send();
    expect(subjects()).toEqual(["Refused after", "Refused before"]);
    expect(mail.mock.calls.map(([message]) => message.text)).toEqual([text, text]);
  });

  it("is not made when a line changes while it is put together", async () => {
    const person = await daily();
    await queue("refund-sent", person.id, { subject: "Refund" });
    await send();
    clockAt("08:00", 1);
    // Once, right after the summary was written: what a change of the settings at that moment does.
    await db.$executeRaw`CREATE SEQUENCE once_only`;
    await db.$executeRaw`
      CREATE FUNCTION change_lines() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.kind = 'daily-summary' AND nextval('once_only') = 1 THEN
          UPDATE outbox_emails SET next_attempt_at = next_attempt_at - interval '1 minute' WHERE kind = 'refund-sent';
        END IF;
        RETURN NULL;
      END $$`;
    await db.$executeRaw`CREATE TRIGGER change_lines AFTER INSERT ON outbox_emails FOR EACH ROW EXECUTE FUNCTION change_lines()`;
    try {
      await send();
      expect(mail).toHaveBeenCalledTimes(1);
      const summary = await db.outboxEmail.findFirstOrThrow({ where: { kind: SUMMARY_KIND } });
      expect(await db.outboxEmail.count({ where: { summaryId: summary.id, status: "SENT" } })).toBe(1);
    } finally {
      await db.$executeRaw`DROP TRIGGER change_lines ON outbox_emails`;
      await db.$executeRaw`DROP FUNCTION change_lines()`;
      await db.$executeRaw`DROP SEQUENCE once_only`;
    }
  });

  it("owns its lines: a run that read one before cannot send it alone", async () => {
    const [person, other] = [await createUser(), await createUser()];
    clockAt("14:00");
    await queue("final-marking", person.id);
    await queue("chat-unread", other.id);
    const summary = await db.outboxEmail.findFirstOrThrow({ where: { userId: other.id } });
    await sendDueEmails(async (line) => {
      // Between the look and the claim, another run takes the line.
      if (line.userId === person.id) {
        await db.outboxEmail.update({ where: { id: line.id }, data: { summaryId: summary.id } });
      }
      return line.userId === person.id;
    });
    expect(mail).not.toHaveBeenCalled();
  });

  it("holds a message that came after the notice of its hour was read", async () => {
    const person = await daily();
    const readAt = new Date();
    await db.notification.create({
      data: { userId: person.id, category: "DISCUSSION", title: "New message", dedupeKey: "this-hour", readAt },
    });
    clockAt("14:20");
    await queue("chat-unread", person.id, { subject: "Newer", noticeKey: "this-hour" });
    await send();
    clockAt("08:00", 1);
    await send();
    expect(mail.mock.calls[0]?.[0].text).toContain("Newer");
  });

  it("lets a result go by itself when the day has no place for a summary", async () => {
    const person = await daily();
    await queue("final-marking", person.id, { subject: "Result" });
    await queue("project-due", person.id, { subject: "Due" });
    await send();
    clockAt("08:00", 1);
    const now = new Date();
    await db.outboxEmail.createMany({
      data: Array.from({ length: PATIENT_DAILY_LIMIT }, () => ({
        ...email(person.id),
        kind: "review-due",
        nextAttemptAt: now,
        status: "SENT" as const,
        attempts: 1,
        lastAttemptAt: now,
        sentAt: now,
      })),
    });
    await send();
    expect(subjects()).toEqual(["Result"]);
    expect(await waiting()).toBe(1);
  });

  it("ends with its own link, and single emails come back", async () => {
    const person = await daily();
    await queue("chat-unread", person.id);
    await send();
    clockAt("08:00", 1);
    await send();
    clockAt("10:00", 1);
    await queue("project-due", person.id, { subject: "Single again" });
    await send();
    expect(mail).toHaveBeenCalledTimes(1);

    const answer = await press(mail.mock.calls[0]![0].stop!.page!);
    expect([answer.status, answer.headers.get("location")]).toEqual([303, "/unsubscribe/stopped"]);
    await send();
    expect(subjects()[1]).toBe("Single again");
    expect(await db.noticePreference.count()).toBe(0);
  });

  it("is only for people who chose it, and not for a banned one", async () => {
    const person = await daily();
    await queue("chat-unread", person.id);
    await send();
    await db.user.update({ where: { id: person.id }, data: { banned: true } });
    clockAt("08:00", 1);
    await send();
    expect(mail).not.toHaveBeenCalled();
  });
});
