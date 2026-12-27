import { randomBytes, randomUUID } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // Set before `@/env` is first read. Not real keys: nothing is sent (support/fake-push.ts).
  process.env.WEB_PUSH_PUBLIC_KEY = "test-public-key";
  process.env.WEB_PUSH_PRIVATE_KEY = "test-private-key";
});

import { allowBrowserMessages, chooseNotice, endBrowserMessages } from "@/actions/notifications";
import { allowBrowser, allowedBrowsers } from "@/lib/browser-messages/devices";
import {
  BROWSER_DAILY_LIMIT,
  BROWSER_RETRY_MINUTES,
  PATIENT_BROWSER_LIMIT,
  purgeBrowserMessages,
} from "@/lib/browser-messages/outbox";
import { db } from "@/lib/db";
import { istDay, istDayStart } from "@/lib/ist";
import { notify, type Notice } from "@/lib/notices";
import { loadChoices } from "@/lib/notices/choices";
import { setQuietHours } from "@/lib/notices/settings";
import { sweepBrowserMessages, sweepReminders } from "@/lib/reminders";

import { databaseMessage } from "./support/database-error";
import { fakePush } from "./support/fake-push";
import { createCohort, createCourse, createTenant, createUser, enrol } from "./support/fixtures";
import { actAs } from "./support/session";

/** Messages in the browser (issue #54, part 2): who gets one, on which device, and when it ends. */

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const fromNow = (ms: number) => new Date(Date.now() + ms);
const keys = () => ({
  p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString("base64url"),
  auth: randomBytes(16).toString("base64url"),
});
const address = () => `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;

afterEach(() => void vi.useRealTimers());

type Person = Awaited<ReturnType<typeof createUser>>;
const signIn = (person: Person, expiresAt = fromNow(7 * DAY)) =>
  db.session.create({
    data: {
      userId: person.id,
      token: randomUUID(),
      expiresAt,
      userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36",
    },
  });
/** A browser of this person that allows messages. */
async function browserOf(person: Person, expiresAt?: Date) {
  const session = await signIn(person, expiresAt);
  const endpoint = address();
  await allowBrowser({ userId: person.id, sessionId: session.id }, { endpoint, ...keys() });
  return { session, endpoint };
}
const news = (userId: string, more: Partial<Notice> = {}): Notice =>
  ({ userId, kind: "result", category: "PROJECT", title: "Passed with 91 of 100", actionUrl: "/learn/projects/1", ...more }) as Notice;
const texts = () => fakePush.sent.map(({ text }) => JSON.parse(text) as Record<string, string>);
const statuses = async () => (await db.browserMessage.findMany({ orderBy: { createdAt: "asc" } })).map((m) => m.status);

describe("allowing messages", () => {
  it("is for one device, which the person sees and can end, and nobody else can", async () => {
    const [person, other] = [await createUser(), await createUser()];
    const session = await signIn(person);
    actAs({ ...person, sessionId: session.id });
    expect((await allowBrowserMessages({ endpoint: address(), ...keys() }))?.data).toEqual({ ok: true });
    // Pressed again on the same device, it is still one.
    await allowBrowserMessages({ endpoint: address(), ...keys() });
    await browserOf(person);
    const list = await allowedBrowsers(person.id, session.id);
    expect(list.map(({ label, isCurrent }) => [label, isCurrent]).sort()).toEqual([
      ["Chrome on Windows", false],
      ["Chrome on Windows", true],
    ]);
    const { id } = list.find((b) => b.isCurrent)!;

    actAs({ ...other, sessionId: (await signIn(other)).id });
    expect((await endBrowserMessages({ id }))?.serverError).toBeDefined();
    expect(await db.browserSubscription.count()).toBe(2);
    actAs({ ...person, sessionId: session.id });
    expect((await endBrowserMessages({ id }))?.data).toEqual({ ok: true });
    expect((await allowedBrowsers(person.id, session.id)).map((b) => b.isCurrent)).toEqual([false]);
  });

  it("in a browser that somebody else used before, ends it for them", async () => {
    const [before, now] = [await createUser(), await createUser()];
    const { endpoint } = await browserOf(before);
    await allowBrowser({ userId: now.id, sessionId: (await signIn(now)).id }, { endpoint, ...keys() });
    await notify(db, [news(before.id), news(now.id)]);
    await sweepBrowserMessages();
    expect(fakePush.sent).toHaveLength(1);
    expect((await db.browserSubscription.findMany()).map((b) => b.userId)).toEqual([now.id]);
  });

  it("is refused for an address that is no push service, also by the database when it is not https", async () => {
    const person = await createUser();
    const session = await signIn(person);
    actAs({ ...person, sessionId: session.id });
    for (const endpoint of ["https://127.0.0.1/x", "https://metadata.internal/x", "http://fcm.googleapis.com/x"]) {
      expect((await allowBrowserMessages({ endpoint, ...keys() }))?.validationErrors, endpoint).toBeDefined();
    }
    const refused = await db.browserSubscription
      .create({ data: { userId: person.id, sessionId: session.id, endpoint: "http://fcm.googleapis.com/x", ...keys() } })
      .catch((err: unknown) => err);
    expect(databaseMessage(refused)).toContain("browser_subscriptions_https_only");
  });
});

describe("a message", () => {
  it("goes to each device once, with our own words and a page of ours", async () => {
    const person = await createUser();
    const [one, two] = [await browserOf(person), await browserOf(person)];
    await notify(db, news(person.id));
    await notify(db, news((await createUser()).id));
    await Promise.all([sweepBrowserMessages(), sweepBrowserMessages()]);
    await sweepBrowserMessages();
    expect(fakePush.sent.map((s) => s.endpoint).sort()).toEqual([one.endpoint, two.endpoint].sort());
    expect(texts()[0]).toMatchObject({ body: expect.stringContaining("news about a result"), path: "/learn/projects/1" });
    // Not the whole payload: its tag is a random id.
    expect(`${texts()[0]!.title} ${texts()[0]!.body}`).not.toMatch(/91|Passed/);
    expect((await db.browserSubscription.findFirstOrThrow()).lastOkAt).not.toBeNull();
  });

  it("never leads to another site", async () => {
    const person = await createUser();
    await browserOf(person);
    await notify(db, ["https://evil.test", "//evil.test", "/\\evil.test"].map((actionUrl) => news(person.id, { actionUrl })));
    await sweepBrowserMessages();
    expect(texts().map((t) => t.path)).toEqual(Array(3).fill("/learn/notifications"));
  });

  it("is not sent twice by a job that runs again", async () => {
    const person = await createUser();
    await browserOf(person);
    for (let i = 0; i < 2; i += 1) {
      await notify(db, news(person.id, { dedupeKey: "same" }));
      await sweepBrowserMessages();
      // As after the clean-up of old messages.
      await db.browserMessage.deleteMany();
    }
    expect(fakePush.sent).toHaveLength(1);
  });

  it("is not sent when the notice was read, or its kind was switched off, also after it was queued", async () => {
    const [reads, stops] = [await createUser(), await createUser()];
    await browserOf(reads);
    await browserOf(stops);
    await notify(db, [news(reads.id), news(stops.id)]);
    await db.notification.updateMany({ where: { userId: reads.id }, data: { readAt: new Date() } });
    actAs(stops);
    expect((await chooseNotice({ kind: "result", channel: "BROWSER", on: false }))?.data?.ok).toBe(true);
    await sweepBrowserMessages();
    await notify(db, news(stops.id));
    await sweepBrowserMessages();
    expect(fakePush.sent).toEqual([]);
    expect(await statuses()).toEqual(["DROPPED", "DROPPED"]);
  });

  it("can be wanted without the notice in the app", async () => {
    const person = await createUser();
    await browserOf(person);
    actAs(person);
    await chooseNotice({ kind: "chat-message", channel: "APP", on: false });
    await notify(db, news(person.id, { kind: "chat-message" }));
    await sweepBrowserMessages();
    expect(await db.notification.count()).toBe(0);
    expect(fakePush.sent).toHaveLength(1);
  });

  it("is a choice only for who has allowed a device, and never about money", async () => {
    const person = await createUser();
    const offered = async () =>
      (await loadChoices(person.id)).filter((c) => c.ways.some((w) => w.channel === "BROWSER")).map((c) => c.kind);
    expect(await offered()).toEqual([]);
    await browserOf(person);
    expect(await offered()).toContain("class-reminder");
    expect(await offered()).not.toContain("payment");
    await notify(db, news(person.id, { kind: "payment" }));
    expect(await db.browserMessage.count()).toBe(0);
  });

  it("stops at the day's limit, which leaves room for a class", async () => {
    const person = await createUser();
    await browserOf(person);
    await browserOf(person);
    await notify(db, Array.from({ length: PATIENT_BROWSER_LIMIT + 3 }, () => news(person.id)));
    await sweepBrowserMessages();
    expect(fakePush.sent).toHaveLength(PATIENT_BROWSER_LIMIT * 2);
    const moved = { kind: "class-change", startsAt: fromNow(60 * MINUTE) } as const;
    await notify(db, Array.from({ length: BROWSER_DAILY_LIMIT }, () => news(person.id, moved)));
    await sweepBrowserMessages();
    expect(fakePush.sent).toHaveLength(BROWSER_DAILY_LIMIT * 2);
    expect(fakePush.sent.at(-1)!.urgent).toBe(true);
  });
});

describe("a class that begins soon", () => {
  /** In 50 minutes, with one student who allowed a browser and wants no emails about it. */
  async function classSoon() {
    const { tenant, owner } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const cohort = await createCohort(course);
    const student = await createUser();
    await enrol(student, course.id, { cohortId: cohort.id });
    await browserOf(student);
    actAs(student);
    await chooseNotice({ kind: "class-reminder", channel: "EMAIL", on: false });
    return db.liveSession.create({
      data: {
        organizationId: tenant.id,
        purpose: "COHORT_CLASS",
        courseId: course.id,
        cohortId: cohort.id,
        title: "Indexes",
        scheduledStartAt: fromNow(50 * MINUTE),
        scheduledEndAt: fromNow(110 * MINUTE),
        hostId: owner.id,
        joinUrl: "https://meet.example.test/x",
      },
    });
  }

  it("is told once, and never after it began", async () => {
    await classSoon();
    await sweepReminders();
    await sweepBrowserMessages();
    await sweepReminders();
    await sweepBrowserMessages();
    expect(texts()).toMatchObject([{ body: expect.stringContaining("coming up"), path: "/learn" }]);
    expect(fakePush.sent[0]!.usefulForSeconds).toBeLessThanOrEqual(50 * 60);
  });

  it("is not told when it was cancelled in between", async () => {
    const { id } = await classSoon();
    await sweepReminders();
    await db.liveSession.update({ where: { id }, data: { status: "CANCELLED" } });
    await sweepBrowserMessages();
    expect(fakePush.sent).toEqual([]);
  });
});

describe("messages end", () => {
  it.each([
    ["the person signs out there", (p: Person) => db.session.deleteMany({ where: { userId: p.id } })],
    ["the sign-in runs out", (p: Person) => db.session.updateMany({ where: { userId: p.id }, data: { expiresAt: fromNow(-MINUTE) } })],
    ["the person is banned", (p: Person) => db.user.update({ where: { id: p.id }, data: { banned: true } })],
    ["the person is erased", (p: Person) => db.user.update({ where: { id: p.id }, data: { erasedAt: new Date() } })],
  ])("when %s", async (_, happens) => {
    const person = await createUser();
    await browserOf(person);
    await notify(db, news(person.id));
    await happens(person);
    await sweepBrowserMessages();
    expect(fakePush.sent).toEqual([]);
    expect([await db.browserSubscription.count(), await db.browserMessage.count()]).toEqual([0, 0]);
  });

  it("when the browser has ended them itself, and other devices go on", async () => {
    const person = await createUser();
    const [gone, stays] = [await browserOf(person), await browserOf(person)];
    fakePush.answer(gone.endpoint, "gone");
    await notify(db, news(person.id));
    expect(await sweepBrowserMessages()).toMatchObject({ browserMessagesSent: 1, browsersEnded: 1 });
    expect((await db.browserSubscription.findMany()).map((b) => b.endpoint)).toEqual([stays.endpoint]);
  });
});

describe("a push service that fails", () => {
  it("is asked again later with the same message, and not for ever", async () => {
    const person = await createUser();
    const { endpoint } = await browserOf(person);
    fakePush.answer(endpoint, "later");
    await notify(db, news(person.id));
    await sweepBrowserMessages();
    await sweepBrowserMessages();
    expect(fakePush.sent).toHaveLength(1);
    let minutes = 0;
    for (const wait of BROWSER_RETRY_MINUTES) {
      minutes += wait + 1;
      await sweepBrowserMessages(fromNow(minutes * MINUTE));
    }
    expect(fakePush.sent).toHaveLength(BROWSER_RETRY_MINUTES.length);
    expect(new Set(fakePush.sent.map((s) => s.text)).size).toBe(1);
    expect(await statuses()).toEqual(["FAILED"]);
  });

  it("is not asked again when it refuses", async () => {
    const person = await createUser();
    const { endpoint } = await browserOf(person);
    fakePush.answer(endpoint, "refused");
    await notify(db, news(person.id));
    await sweepBrowserMessages();
    await sweepBrowserMessages(fromNow(DAY / 2));
    expect(fakePush.sent).toHaveLength(1);
    expect(await statuses()).toEqual(["FAILED"]);
  });
});

describe("quiet hours", () => {
  it("hold back what can wait, but not a class that moves tomorrow morning", async () => {
    const person = await createUser();
    await browserOf(person);
    await setQuietHours(person.id, { from: 1_320, until: 480 });
    const today = istDay(new Date()) + 1;
    vi.useFakeTimers({ toFake: ["Date"], now: istDayStart(today, 23) });
    const moved = (day: number, hour: number, title: string) =>
      news(person.id, { kind: "class-change", startsAt: istDayStart(day, hour), actionUrl: `/${title}` });
    await notify(db, [news(person.id, { kind: "chat-message", actionUrl: "/chat" })]);
    await notify(db, moved(today + 1, 10, "tomorrow"));
    await notify(db, moved(today + 3, 10, "later"));
    await sweepBrowserMessages();
    expect(texts().map((t) => t.path)).toEqual(["/tomorrow"]);
    vi.setSystemTime(istDayStart(today + 1, 8));
    await sweepBrowserMessages();
    expect(texts().map((t) => t.path).slice(1).sort()).toEqual(["/chat", "/later"]);
  });
});

it("deletes messages a week after their time", async () => {
  const person = await createUser();
  await browserOf(person);
  await notify(db, news(person.id));
  await sweepBrowserMessages();
  expect(await purgeBrowserMessages(fromNow(7 * DAY))).toBe(0);
  expect(await purgeBrowserMessages(fromNow(8 * DAY + MINUTE))).toBe(1);
});
